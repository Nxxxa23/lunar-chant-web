import "server-only";

import { isRejectedPlatformCredential, withPlatformRequest } from "@/server/platform/request";

import type {
  AccountLibrary,
  PlatformCredential,
  PlatformPlaylist,
  Playlist,
  PlaylistItemResult,
  Track,
} from "@/shared/contracts";
import {
  withActiveCredential,
  requireActiveAccount,
  readSession,
  type ActiveAccount,
} from "./client";
import {
  AccountHttpError,
  accountChanged,
  accountResponse,
  sessionExpired,
  asRecord,
  invalidRequest,
  jsonObject,
} from "./http";
import {
  checkedPlaylistId,
  checkedTrack,
  checkedTrackId,
  scopedLibraryRequest,
} from "./library";

type PlaylistPlatform = Pick<
  typeof import("@/server/platform"),
  | "readPlaylists"
  | "createPlaylist"
  | "deletePlaylist"
  | "setMembership"
  | "setFavorite"
  | "readFavorites"
> & {
  findFavoritePlaylist(
    provider: PlatformCredential["provider"],
    playlists: PlatformPlaylist[],
  ): PlatformPlaylist | null;
};

type SnapshotWrite = {
  mode: "replaceAll" | "merge";
  items: PlatformPlaylist[];
  removedProviderIds?: string[];
};

type SnapshotResult = {
  items: Playlist[];
  syncedAt: string;
  favoriteTrackIds: string[];
};
type ScopedOperation = (auth: ActiveAccount, credential: PlatformCredential) => Promise<Response>;

const NETEASE_PLAYLIST_SYNC_TIMEOUT_MS = 60_000;

function upstreamError(error: unknown): AccountHttpError {
  if (
    error instanceof Error &&
    error.name === "PlatformError" &&
    "status" in error &&
    typeof error.status === "number" &&
    Number.isInteger(error.status) &&
    error.status >= 400 &&
    error.status <= 599 &&
    "code" in error &&
    typeof error.code === "string" &&
    /^[A-Z][A-Z0-9_]{0,63}$/.test(error.code)
  ) {
    return new AccountHttpError(error.status, error.code, error.message);
  }
  return new AccountHttpError(
    502,
    "UPSTREAM_UNAVAILABLE",
    "暂时无法访问音乐平台，请重试",
  );
}

function stateUnknown(
  message = "暂时无法确认远程歌单状态，请先同步歌单再重试",
) {
  return new AccountHttpError(409, "PLAYLIST_STATE_UNKNOWN", message);
}

function playlistMissing() {
  return new AccountHttpError(
    404,
    "RESOURCE_NOT_FOUND",
    "找不到对应的远程歌单，请先同步歌单",
  );
}

function favoriteMissing() {
  return new AccountHttpError(
    409,
    "FAVORITE_PLAYLIST_MISSING",
    "还没有同步到远程「我喜欢」歌单，请先同步歌单",
  );
}

function providerMismatch() {
  return new AccountHttpError(
    400,
    "TRACK_PROVIDER_MISMATCH",
    "歌曲与当前歌单的平台不同",
  );
}

function assertWritable(auth: ActiveAccount, playlist?: PlatformPlaylist) {
  const account = auth.session.activeAccount;
  if (account?.provider === "qq") {
    throw new AccountHttpError(
      405,
      "PLATFORM_READ_ONLY",
      "QQ 音乐歌单只支持读取",
    );
  }
  if (
    playlist &&
    (playlist.provider !== account?.provider ||
      playlist.providerOwnerUserId !== account.providerUserId)
  ) {
    throw new AccountHttpError(
      403,
      "ACCOUNT_ACCESS_DENIED",
      "当前歌单不属于正在登录的音乐账号",
    );
  }
}

function assertTrackProvider(trackId: string, credential: PlatformCredential) {
  if (!trackId.startsWith(`${credential.provider}:`)) throw providerMismatch();
}

async function writeRemote<T>(auth: ActiveAccount, operation: () => Promise<T>) {
  const session = await readSession(auth.sessionToken, auth.requestId ?? "");
  if (!session.user) throw sessionExpired();
  if (session.revision !== auth.revision || session.activeAccount?.id !== auth.accountId) throw accountChanged();
  return operation();
}

async function mutationError(operation: () => Promise<unknown>) {
  try {
    await operation();
    return undefined;
  } catch (error) {
    if (isRejectedPlatformCredential(error) || error instanceof AccountHttpError) throw error;
    return upstreamError(error);
  }
}

function confirmResult(confirmed: boolean, failure?: AccountHttpError): void {
  if (!confirmed)
    throw failure && failure.status < 500 ? failure : stateUnknown();
}

function matchingMembers(playlist: PlatformPlaylist, trackId: string) {
  return playlist.members.filter(({ track }) => track.id === trackId);
}

async function membershipInput(request: Request, trackId: string) {
  checkedTrackId(trackId);
  const { present, track } = await jsonObject(request);
  if (typeof present !== "boolean") throw invalidRequest();
  return {
    present,
    track: track === undefined ? undefined : checkedTrack(trackId, track),
  };
}

async function knownTrack(auth: ActiveAccount, id: string, track?: Track) {
  if (track) return track;
  const library = await scopedLibraryRequest<AccountLibrary>(
    auth,
    "/me/library",
  );
  const known = library.items.find((item) => item.id === id);
  if (!known)
    throw new AccountHttpError(404, "RESOURCE_NOT_FOUND", "找不到对应的曲目");
  return known;
}

export function createPlaylistHandlers(platform: PlaylistPlatform) {
  const accountOperations = new Map<string, Promise<void>>();

  function scopedOperation(
    request: Request,
    run: ScopedOperation,
    neteaseTimeoutMs?: number,
  ) {
    return accountResponse(request, async () => {
      const auth = await requireActiveAccount(request);
      // Keep an older readback from overwriting a later write from another browser of this account.
      const job = (
        accountOperations.get(auth.accountId) ?? Promise.resolve()
      ).then(() =>
        withPlatformRequest(
          auth.requestId ?? "",
          request.signal,
          () => withActiveCredential(auth, (credential) => run(auth, credential)),
          auth.session.activeAccount?.provider === "netease" ? neteaseTimeoutMs : undefined,
        ),
      );
      const settled = job.then(
        () => {},
        () => {},
      );
      accountOperations.set(auth.accountId, settled);
      try {
        return await job;
      } finally {
        if (accountOperations.get(auth.accountId) === settled)
          accountOperations.delete(auth.accountId);
      }
    });
  }

  async function readPlaylists(
    credential: PlatformCredential,
    afterWrite = false,
  ) {
    try {
      const lists = await platform.readPlaylists(credential);
      const ids = new Set<string>();
      for (const list of lists) {
        if (
          list.provider !== credential.provider ||
          !list.providerPlaylistId.trim() ||
          ids.has(list.providerPlaylistId)
        ) {
          throw new Error("Invalid platform playlist readback");
        }
        ids.add(list.providerPlaylistId);
      }
      return lists;
    } catch (error) {
      if (isRejectedPlatformCredential(error)) throw error;
      throw afterWrite ? stateUnknown() : upstreamError(error);
    }
  }

  async function saveSnapshot(
    auth: ActiveAccount,
    credential: PlatformCredential,
    playlists: PlatformPlaylist[],
    snapshot: SnapshotWrite,
    afterWrite = false,
    favoriteTarget?: {
      playlistId: string;
      trackId: string;
      present: boolean;
      failure?: AccountHttpError;
    },
  ) {
    let favoriteTrackIds: string[] | undefined;
    let items = snapshot.items;
    if (credential.provider !== "qq") {
      const favorite = platform.findFavoritePlaylist(
        credential.provider,
        playlists,
      );
      if (
        favoriteTarget &&
        favorite?.providerPlaylistId !== favoriteTarget.playlistId
      )
        throw stateUnknown();
      // The Kugou fallback can only return favorites among known tracks. Include the incoming members.
      const knownTracks = new Map<string, Track>();
      if (!favorite && credential.provider === "kugou") {
        const library = await scopedLibraryRequest<AccountLibrary>(
          auth,
          "/me/library",
        );
        for (const track of library.items) knownTracks.set(track.id, track);
        for (const list of items) {
          for (const { track } of list.members)
            knownTracks.set(track.id, track);
        }
      }
      try {
        ({ trackIds: favoriteTrackIds } = await platform.readFavorites({
          ...credential,
          playlists,
          knownTracks: [...knownTracks.values()],
        }));
      } catch (error) {
        if (isRejectedPlatformCredential(error)) throw error;
      throw afterWrite ? stateUnknown() : upstreamError(error);
      }
      if (favoriteTarget) {
        confirmResult(
          favoriteTrackIds.includes(favoriteTarget.trackId) ===
            favoriteTarget.present,
          favoriteTarget.failure,
        );
      }
      if (
        favorite &&
        !items.some(
          (item) => item.providerPlaylistId === favorite.providerPlaylistId,
        )
      ) {
        if (favoriteTarget) {
          items = [...items, favorite];
        } else if (favoriteTrackIds.length > 0) {
          const library = await scopedLibraryRequest<AccountLibrary>(
            auth,
            "/me/library",
          );
          const known = new Set(library.items.map(({ id }) => id));
          for (const list of items)
            for (const { track } of list.members) known.add(track.id);
          // The favorite IDs must reference library tracks or members saved in the same transaction.
          if (favoriteTrackIds.some((id) => !known.has(id)))
            items = [...items, favorite];
        }
      }
    }
    return scopedLibraryRequest<SnapshotResult>(auth, "/playlists/snapshot", {
      ...snapshot,
      items,
      favoriteTrackIds,
    });
  }

  async function changeMembers(
    auth: ActiveAccount,
    credential: PlatformCredential,
    playlist: PlatformPlaylist,
    track: Track,
    present: boolean,
  ) {
    const entries = matchingMembers(playlist, track.id);
    let providerEntryIds: (string | undefined)[] = [undefined];
    if (credential.provider === "kugou" && !present) {
      providerEntryIds = [
        ...new Set(
          entries.map(({ providerEntryId }) => providerEntryId ?? undefined),
        ),
      ];
      if (providerEntryIds.some((id) => !id?.trim())) {
        throw new AccountHttpError(
          409,
          "PROVIDER_ENTRY_ID_MISSING",
          "这首歌缺少酷狗 fileId，请先同步歌单再试",
        );
      }
    }
    return mutationError(async () => {
      for (const providerEntryId of providerEntryIds) {
        await writeRemote(auth, () => platform.setMembership({
          ...credential,
          providerPlaylistId: playlist.providerPlaylistId,
          track,
          providerEntryId,
          present,
        }));
      }
    });
  }

  return {
    sync(request: Request) {
      return scopedOperation(request, async (auth, credential) => {
        const items = await readPlaylists(credential);
        return Response.json(
          await saveSnapshot(auth, credential, items, {
            mode: "replaceAll",
            items,
          }),
        );
      }, NETEASE_PLAYLIST_SYNC_TIMEOUT_MS);
    },

    create(request: Request) {
      return scopedOperation(request, async (auth, credential) => {
        assertWritable(auth);
        const { title, tracks } = await jsonObject(request);
        if (
          typeof title !== "string" ||
          title.trim().length > 510 ||
          (tracks !== undefined && !Array.isArray(tracks))
        ) {
          throw invalidRequest();
        }
        const selected = (tracks ?? []).map((value: unknown) => {
          const id = asRecord(value)?.id;
          if (typeof id !== "string") throw invalidRequest();
          return checkedTrack(id, value);
        });
        let id: string;
        try {
          ({ providerPlaylistId: id } = await writeRemote(auth, () => platform.createPlaylist({
            ...credential,
            title: title.trim() || "新建歌单",
          })));
          if (!id?.trim()) throw new Error("Missing platform playlist ID");
        } catch (error) {
          if (isRejectedPlatformCredential(error) || error instanceof AccountHttpError) throw error;
          const failure = upstreamError(error);
          if (failure.status < 500) throw failure;
          await readPlaylists(credential, true);
          // The platform did not return a playlist ID. A same-titled playlist cannot confirm this creation.
          throw stateUnknown("暂时无法确认歌单是否已创建，请先同步歌单再重试");
        }
        const attempts = new Map<string, AccountHttpError | undefined>();
        for (const track of selected) {
          if (attempts.has(track.id)) continue;
          const failure =
            track.provider === credential.provider
              ? await mutationError(() =>
                  writeRemote(auth, () => platform.setMembership({
                    ...credential,
                    providerPlaylistId: id,
                    track,
                    present: true,
                  })),
                )
              : providerMismatch();
          attempts.set(track.id, failure);
        }
        const playlists = await readPlaylists(credential, true);
        const created = playlists.find(
          (list) => list.providerPlaylistId === id,
        );
        if (!created)
          throw stateUnknown("歌单已创建，暂时无法读回，请先同步歌单");
        assertWritable(auth, created);
        const confirmed = new Set(created.members.map(({ track }) => track.id));
        const itemResults: PlaylistItemResult[] = selected.map(
          ({ id: trackId }) => {
            if (confirmed.has(trackId)) return { trackId, present: true };
            const failure = attempts.get(trackId);
            const errorCode =
              failure && failure.status !== 504
                ? failure.code
                : "PLAYLIST_STATE_UNKNOWN";
            return { trackId, present: false, errorCode };
          },
        );
        const saved = await saveSnapshot(
          auth,
          credential,
          playlists,
          { mode: "merge", items: [created] },
          true,
        );
        const playlist = saved.items.find(
          (item) => item.providerPlaylistId === id,
        );
        if (!playlist)
          throw stateUnknown("歌单已创建，暂时无法读回，请先同步歌单");
        return Response.json({ playlist, itemResults }, { status: 201 });
      });
    },

    remove(request: Request, id: string) {
      return scopedOperation(request, async (auth, credential) => {
        const local = await scopedLibraryRequest<Playlist>(
          auth,
          `/playlists/${checkedPlaylistId(id)}`,
        );
        assertWritable(auth, local);
        let playlists = await readPlaylists(credential);
        const remote = playlists.find(
          (item) => item.providerPlaylistId === local.providerPlaylistId,
        );
        if (remote) {
          assertWritable(auth, remote);
          const failure = await mutationError(() =>
            writeRemote(auth, () => platform.deletePlaylist({
              ...credential,
              providerPlaylistId: remote.providerPlaylistId,
            })),
          );
          playlists = await readPlaylists(credential, true);
          confirmResult(
            !playlists.some(
              (item) => item.providerPlaylistId === remote.providerPlaylistId,
            ),
            failure,
          );
        }
        await saveSnapshot(
          auth,
          credential,
          playlists,
          {
            mode: "merge",
            items: [],
            removedProviderIds: [local.providerPlaylistId],
          },
          Boolean(remote),
        );
        return new Response(null, { status: 204 });
      });
    },

    membership(request: Request, id: string, trackId: string) {
      return scopedOperation(request, async (auth, credential) => {
        const { present, track } = await membershipInput(request, trackId);
        const local = await scopedLibraryRequest<Playlist>(
          auth,
          `/playlists/${checkedPlaylistId(id)}`,
        );
        assertWritable(auth, local);
        assertTrackProvider(trackId, credential);
        let playlists = await readPlaylists(credential);
        let remote = playlists.find(
          (item) => item.providerPlaylistId === local.providerPlaylistId,
        );
        if (!remote) throw playlistMissing();
        assertWritable(auth, remote);
        const members = matchingMembers(remote, trackId);
        const changed = members.length > 0 !== present;
        if (changed) {
          const selected = await knownTrack(
            auth,
            trackId,
            members[0]?.track ??
              track ??
              matchingMembers(local, trackId)[0]?.track,
          );
          const failure = await changeMembers(
            auth,
            credential,
            remote,
            selected,
            present,
          );
          playlists = await readPlaylists(credential, true);
          remote = playlists.find(
            (item) => item.providerPlaylistId === local.providerPlaylistId,
          );
          if (!remote) throw stateUnknown();
          assertWritable(auth, remote);
          confirmResult(
            matchingMembers(remote, trackId).length > 0 === present,
            failure,
          );
        }
        const saved = await saveSnapshot(
          auth,
          credential,
          playlists,
          { mode: "merge", items: [remote] },
          changed,
        );
        const playlist = saved.items.find((item) => item.id === local.id);
        if (!playlist) throw stateUnknown();
        return Response.json({ playlist, present });
      });
    },

    favorite(request: Request, trackId: string) {
      return scopedOperation(request, async (auth, credential) => {
        const { present, track } = await membershipInput(request, trackId);
        if (auth.session.activeAccount?.provider === "qq") {
          if (!trackId.startsWith("qq:")) throw providerMismatch();
          return Response.json(
            await scopedLibraryRequest<{ trackId: string; present: boolean }>(
              auth,
              `/favorites/${encodeURIComponent(trackId)}`,
              { present, track },
            ),
          );
        }
        assertTrackProvider(trackId, credential);
        let playlists = await readPlaylists(credential);
        const favorite = platform.findFavoritePlaylist(
          credential.provider,
          playlists,
        );
        if (!favorite) throw favoriteMissing();
        assertWritable(auth, favorite);
        const members = matchingMembers(favorite, trackId);
        const changed = members.length > 0 !== present;
        let failure: AccountHttpError | undefined;
        if (changed) {
          const selected = await knownTrack(
            auth,
            trackId,
            members[0]?.track ?? track,
          );
          if (
            credential.provider === "kugou" &&
            !present &&
            members.length > 1
          ) {
            failure = await changeMembers(
              auth,
              credential,
              favorite,
              selected,
              false,
            );
          } else {
            if (
              credential.provider === "kugou" &&
              !present &&
              !members[0].providerEntryId?.trim()
            ) {
              throw new AccountHttpError(
                409,
                "PROVIDER_ENTRY_ID_MISSING",
                "这首歌缺少酷狗 fileId，请先同步歌单再试",
              );
            }
            failure = await mutationError(() =>
              writeRemote(auth, () => platform.setFavorite({ ...credential, track: selected, present })),
            );
          }
          playlists = await readPlaylists(credential, true);
        }
        await saveSnapshot(
          auth,
          credential,
          playlists,
          { mode: "merge", items: [] },
          changed,
          {
            playlistId: favorite.providerPlaylistId,
            trackId,
            present,
            failure,
          },
        );
        return Response.json({ trackId, present });
      });
    },
  };
}
