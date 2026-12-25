import assert from "node:assert/strict";
import Module, { createRequire } from "node:module";
import { test, type TestContext } from "node:test";
import { setImmediate } from "node:timers/promises";
import type {
  AccountSummary,
  MusicProvider,
  PlatformPlaylist,
  Playlist,
  SessionView,
  Track,
} from "@/shared/contracts";

const testRequire = createRequire(__filename);
const marker = testRequire.resolve("server-only");
testRequire.cache[marker] ??= Object.assign(new Module(marker), {
  loaded: true,
});
const {
  createPlaylistHandlers,
}: typeof import("@/server/account/playlist-handlers") = testRequire(
  "../../src/server/account/playlist-handlers",
);

const site = "https://a06.example.test";
const backend = "http://127.0.0.1:18006";
const token = "a06-fixture-internal";
const requestId = "a06-fixture-request";
const platformCredential = "fixture-private-platform-cookie";
const platformOwner = "12345";
process.env.APP_PUBLIC_ORIGIN = site;
process.env.APP_INTERNAL_BASE_URL = backend;
process.env.APP_INTERNAL_TOKEN = token;

function platformError(status: number, code: string, message = code) {
  return Object.assign(new Error(message), {
    name: "PlatformError",
    status,
    code,
  });
}

function track(provider: MusicProvider, key: string): Track {
  return {
    id: `${provider}:${Buffer.from(key).toString("base64url")}`,
    provider,
    providerTrackKey: key,
    title: `曲目 ${key}`,
    artists: ["测试艺人"],
    album: null,
    coverUrl: null,
    durationMs: 150_000,
    providerData: {},
  };
}

function playlist(
  provider: MusicProvider,
  id: string,
  title: string,
  members: PlatformPlaylist["members"] = [],
): PlatformPlaylist {
  return {
    provider,
    providerPlaylistId: id,
    providerOwnerUserId: platformOwner,
    globalCollectionId: null,
    title,
    description: "",
    coverUrl: null,
    members,
  };
}

function remote(
  track: Track,
  providerEntryId: string | null = null,
): PlatformPlaylist["members"][number] {
  return { track, providerEntryId, origin: "REMOTE" };
}

type Snapshot = {
  mode: "merge" | "replaceAll";
  items: PlatformPlaylist[];
  removedProviderIds?: string[];
  favoriteTrackIds?: string[];
};
type Platform = Parameters<typeof createPlaylistHandlers>[0];

function fixture(
  t: TestContext,
  provider: MusicProvider,
  remoteLists: PlatformPlaylist[] = [],
) {
  const account: AccountSummary = {
    id: "22",
    provider,
    providerUserId: platformOwner,
    nickname: "测试账号",
    avatarUrl: null,
    vip: false,
    authorizationStatus: "AUTHORIZED",
  };
  const session: SessionView = {
    user: { id: "1", username: "fixture_user" },
    bindingRevision: 1,
    activeAccount: account,
    accounts: [account],
    revision: 3,
  };
  const syncedAt = "2026-01-01T00:00:00.000Z";
  const state = {
    session,
    remoteLists: structuredClone(remoteLists),
    local: remoteLists.map((item, index): Playlist => ({
      ...structuredClone(item),
      id: String(index + 1),
      syncedAt,
    })),
    library: new Map(
      remoteLists.flatMap((item) =>
        item.members.map(({ track }) => [track.id, track] as const),
      ),
    ),
    favorites: [] as string[],
  };
  const snapshots: Snapshot[] = [];
  const upstream: string[] = [];
  const membershipWrites: Parameters<Platform["setMembership"]>[0][] = [];
  const rejected = (code: string, status: number) =>
    Response.json({ code, message: code, requestId }, { status });
  let identity = remoteLists.length + 1;

  t.mock.method(globalThis, "fetch", async (url: URL, init: RequestInit) => {
    assert.equal(url.origin, backend);
    const headers = new Headers(init.headers);
    assert.equal(headers.get("Authorization"), `Bearer ${token}`);
    assert.equal(headers.get("X-Session-Token"), "fixture-browser");
    assert.equal(headers.get("X-Request-Id"), requestId);
    const path = decodeURIComponent(url.pathname).replace("/internal/v1", "");
    if (path === "/session") return Response.json(state.session);
    if (
      headers.get("X-Account-Id") !== state.session.activeAccount?.id ||
      headers.get("X-Session-Revision") !== String(state.session.revision)
    ) {
      return rejected("ACCOUNT_CHANGED", 409);
    }
    if (path === "/session/active-credential")
      return Response.json({
        accountId: account.id,
        provider,
        credentialVersion: "1",
        credential: platformCredential,
      });
    if (path === "/me/library")
      return Response.json({ items: [...state.library.values()] });
    if (path === "/favorites")
      return Response.json({ trackIds: state.favorites });
    if (path.startsWith("/favorites/")) {
      const { present, track } = JSON.parse(String(init.body));
      const id = path.slice("/favorites/".length);
      if (track) state.library.set(id, track);
      if (present) state.favorites = [...new Set([...state.favorites, id])];
      else
        state.favorites = state.favorites.filter((favorite) => favorite !== id);
      return Response.json({ trackId: id, present });
    }
    if (init.method === "GET" && path.startsWith("/playlists/")) {
      const item = state.local.find(({ id }) => path === `/playlists/${id}`);
      return item ? Response.json(item) : rejected("RESOURCE_NOT_FOUND", 404);
    }
    assert.equal(path, "/playlists/snapshot");
    const input: Snapshot = JSON.parse(String(init.body));
    snapshots.push(input);
    if (input.favoriteTrackIds) state.favorites = input.favoriteTrackIds;
    const updated = input.items.map((item) => {
      const previous = state.local.find(
        ({ providerPlaylistId }) =>
          providerPlaylistId === item.providerPlaylistId,
      );
      return { ...item, id: previous?.id ?? String(identity++), syncedAt };
    });
    if (input.mode === "replaceAll") state.local = updated;
    else {
      state.local = state.local.filter(
        (item) => !input.removedProviderIds?.includes(item.providerPlaylistId),
      );
      for (const item of updated) {
        const index = state.local.findIndex(({ id }) => item.id === id);
        if (index >= 0) state.local[index] = item;
        else state.local.push(item);
      }
    }
    for (const item of updated) {
      for (const { track } of item.members) state.library.set(track.id, track);
    }
    return Response.json({
      items: state.local,
      syncedAt,
      favoriteTrackIds: state.favorites,
    });
  });

  const platform: Platform = {
    async readPlaylists(input) {
      assert.equal(input.credential, platformCredential);
      assert.equal(input.provider, provider);
      upstream.push("read");
      return structuredClone(state.remoteLists);
    },
    async createPlaylist({ title }) {
      upstream.push(`create:${title}`);
      state.remoteLists.push(playlist(provider, "new", title));
      return { providerPlaylistId: "new" };
    },
    async deletePlaylist({ providerPlaylistId }) {
      upstream.push(`delete:${providerPlaylistId}`);
      state.remoteLists = state.remoteLists.filter(
        (list) => list.providerPlaylistId !== providerPlaylistId,
      );
    },
    async setMembership(input) {
      upstream.push("membership");
      membershipWrites.push(input);
      const target = state.remoteLists.find(
        (item) => item.providerPlaylistId === input.providerPlaylistId,
      );
      assert.ok(target);
      if (input.present)
        target.members.push(
          remote(input.track, provider === "kugou" ? "file-added" : null),
        );
      else
        target.members = target.members.filter(
          (entry) =>
            entry.track.id !== input.track.id ||
            (provider === "kugou" &&
              entry.providerEntryId !== input.providerEntryId),
        );
    },
    async setFavorite(input) {
      upstream.push("favorite");
      const target = platform.findFavoritePlaylist(provider, state.remoteLists);
      assert.ok(target);
      if (input.present) target.members.push(remote(input.track));
      else
        target.members = target.members.filter(
          (entry) => entry.track.id !== input.track.id,
        );
    },
    async readFavorites({ playlists }) {
      upstream.push("favorites");
      const selected = platform.findFavoritePlaylist(provider, playlists);
      return {
        trackIds: [
          ...new Set(selected?.members.map(({ track }) => track.id) ?? []),
        ],
      };
    },
    findFavoritePlaylist(_provider, lists) {
      return lists.find((item) => item.title === "我喜欢") ?? null;
    },
  };
  const handlers = createPlaylistHandlers(platform);
  function request(
    method: string,
    path: string,
    body?: unknown,
    origin = site,
  ) {
    return new Request(`${site}/api/v1${path}`, {
      method,
      headers: {
        Cookie: "lunarchant_session=fixture-browser",
        Origin: origin,
        "Content-Type": "application/json",
        "X-Account-Id": account.id,
        "X-Session-Revision": "3",
        "X-Request-Id": requestId,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }
  return {
    state,
    handlers,
    platform,
    upstream,
    snapshots,
    membershipWrites,
    request,
  };
}

async function expectResponse(response: Response, status: number) {
  assert.equal(response.status, status);
  assert.equal(response.headers.get("Cache-Control"), "private, no-store");
  assert.equal(response.headers.get("X-Request-Id"), requestId);
  if (status === 204) return;
  const payload: unknown = await response.json();
  assert.ok(!JSON.stringify(payload).includes(platformCredential));
  return payload;
}

test("full sync commits one complete snapshot only after favorites are read", async (t) => {
  const song = track("kugou", "abc");
  const { handlers, platform, snapshots, request, upstream } = fixture(
    t,
    "kugou",
    [
      playlist("kugou", "fav", "我喜欢", [
        remote(song, "file-one"),
        remote(song, "file-two"),
      ]),
    ],
  );
  const read = platform.readFavorites;
  platform.readFavorites = async () => {
    throw platformError(502, "UPSTREAM_UNAVAILABLE");
  };
  await expectResponse(
    await handlers.sync(request("POST", "/playlists/sync")),
    502,
  );
  assert.equal(snapshots.length, 0);
  platform.readFavorites = read;
  const saved = await expectResponse(
    await handlers.sync(request("POST", "/playlists/sync")),
    200,
  );
  assert.deepEqual(upstream, ["read", "read", "favorites"]);
  assert.equal(snapshots[0].mode, "replaceAll");
  assert.deepEqual(snapshots[0].favoriteTrackIds, [song.id]);
  assert.deepEqual(
    snapshots[0].items[0].members.map((item) => item.providerEntryId),
    ["file-one", "file-two"],
  );
  assert.ok(saved && typeof saved === "object" && "syncedAt" in saved);
});

test("successful creation retains partial additions and returns results in input order", async (t) => {
  const { handlers, platform, request, state, snapshots, upstream } = fixture(
    t,
    "netease",
    [playlist("netease", "unrelated", "之前的歌单")],
  );
  const first = track("netease", "101");
  const rejected = track("netease", "102");
  const recovered = track("netease", "103");
  const write = platform.setMembership;
  platform.setMembership = async (input) => {
    if (input.track.id === rejected.id)
      throw platformError(400, "TRACK_UNAVAILABLE");
    await write(input);
    if (input.track.id === recovered.id)
      throw platformError(504, "PLATFORM_TIMEOUT");
  };
  const result = (await expectResponse(
    await handlers.create(
      request("POST", "/playlists", {
        title: "    ",
        tracks: [first, rejected, recovered, first],
      }),
    ),
    201,
  )) as { playlist: Playlist; itemResults: unknown[] };
  assert.deepEqual(upstream, [
    "create:新建歌单",
    "membership",
    "membership",
    "read",
    "favorites",
  ]);
  assert.deepEqual(result.itemResults, [
    { trackId: first.id, present: true },
    { trackId: rejected.id, present: false, errorCode: "TRACK_UNAVAILABLE" },
    { trackId: recovered.id, present: true },
    { trackId: first.id, present: true },
  ]);
  assert.equal(result.playlist.providerPlaylistId, "new");
  assert.equal(snapshots[0].mode, "merge");
  assert.deepEqual(
    snapshots[0].items.map(({ providerPlaylistId }) => providerPlaylistId),
    ["new"],
  );
  assert.equal(state.local.length, 2);
});

test("creation timeout reads back but does not guess a playlist ID from its title", async (t) => {
  const { handlers, platform, request, snapshots, upstream, state } = fixture(
    t,
    "netease",
  );
  platform.createPlaylist = async () => {
    state.remoteLists.push(
      playlist("netease", "may-have-been-created", "测试歌单"),
    );
    throw platformError(504, "PLATFORM_TIMEOUT");
  };
  const result = await expectResponse(
    await handlers.create(request("POST", "/playlists", { title: "测试歌单" })),
    409,
  );
  assert.deepEqual(upstream, ["read"]);
  assert.equal(snapshots.length, 0);
  assert.match(JSON.stringify(result), /PLAYLIST_STATE_UNKNOWN/);
});

test("remote membership compares live state, retries safely and preserves the platform entry ID", async (t) => {
  const song = track("kugou", "abc");
  const { handlers, platform, request, state, membershipWrites, snapshots } =
    fixture(t, "kugou", [playlist("kugou", "cloud", "歌单")]);
  state.local[0].members = [
    { track: song, providerEntryId: null, origin: "LOCAL" },
  ];
  const put = (present: boolean, bodyTrack?: Track) =>
    handlers.membership(
      request("PUT", "/playlists/1/tracks/x", {
        present,
        track: bodyTrack,
      }),
      "1",
      song.id,
    );
  await expectResponse(await put(true, song), 200);
  await expectResponse(await put(true, song), 200);
  assert.equal(membershipWrites.length, 1);

  state.remoteLists[0].members.push(remote(song, null));
  const noEntry = await expectResponse(await put(false), 409);
  assert.match(JSON.stringify(noEntry), /PROVIDER_ENTRY_ID_MISSING/);
  assert.equal(membershipWrites.length, 1);
  state.remoteLists[0].members[1].providerEntryId = "file-duplicate";
  const write = platform.setMembership;
  platform.setMembership = async (input) => {
    await write(input);
    if (input.providerEntryId === "file-duplicate")
      throw platformError(504, "PLATFORM_TIMEOUT");
  };
  await expectResponse(await put(false), 200);
  assert.deepEqual(
    membershipWrites.slice(1).map(({ providerEntryId }) => providerEntryId),
    ["file-added", "file-duplicate"],
  );
  assert.equal(snapshots.at(-1)?.items[0].members.length, 0);
});

test("a confirmed upstream write cannot publish a snapshot when readback fails or the account changes", async (t) => {
  const song = track("netease", "42");
  const { handlers, platform, request, state, snapshots } = fixture(
    t,
    "netease",
    [playlist("netease", "cloud", "歌单")],
  );
  const put = () =>
    handlers.membership(
      request("PUT", "/playlists/1/tracks/x", { present: true, track: song }),
      "1",
      song.id,
    );
  const read = platform.readPlaylists;
  platform.readPlaylists = async (input) => {
    if (state.remoteLists[0].members.length > 0)
      throw platformError(502, "UPSTREAM_UNAVAILABLE");
    return read(input);
  };
  assert.match(
    JSON.stringify(await expectResponse(await put(), 409)),
    /PLAYLIST_STATE_UNKNOWN/,
  );
  assert.equal(snapshots.length, 0);
  assert.deepEqual(state.local[0].members, []);
  state.remoteLists[0].members = [];
  platform.readPlaylists = read;
  const write = platform.setMembership;
  platform.setMembership = async (input) => {
    await write(input);
    state.session = {
      ...state.session,
      activeAccount: { ...state.session.activeAccount!, id: "new-account" },
      revision: 4,
    };
  };
  assert.match(
    JSON.stringify(await expectResponse(await put(), 409)),
    /ACCOUNT_CHANGED/,
  );
  assert.equal(snapshots.length, 0);
});

test("overlapping requests for the same target state do not append twice", async (t) => {
  const song = track("netease", "51");
  const { handlers, platform, request, membershipWrites, upstream } = fixture(
    t,
    "netease",
    [playlist("netease", "cloud", "歌单")],
  );
  let announceWrite!: () => void;
  let resumeWrite!: () => void;
  const started = new Promise<void>((resolve) => {
    announceWrite = resolve;
  });
  const pending = new Promise<void>((resolve) => {
    resumeWrite = resolve;
  });
  const write = platform.setMembership;
  platform.setMembership = async (input) => {
    announceWrite();
    await pending;
    await write(input);
  };
  const put = () =>
    handlers.membership(
      request("PUT", "/playlists/1/tracks/x", { present: true, track: song }),
      "1",
      song.id,
    );
  const first = put();
  await started;
  const second = put();
  try {
    await setImmediate();
    assert.deepEqual(upstream, ["read"]);
  } finally {
    resumeWrite();
  }
  await expectResponse(await first, 200);
  await expectResponse(await second, 200);
  assert.equal(membershipWrites.length, 1);
});

test("deletion checks local and upstream ownership before acting and reconciles a timeout", async (t) => {
  const { handlers, platform, request, state, snapshots, upstream } = fixture(
    t,
    "kugou",
    [playlist("kugou", "cloud", "歌单")],
  );
  const remove = (id = "1", origin?: string) =>
    handlers.remove(
      request("DELETE", `/playlists/${id}`, undefined, origin),
      id,
    );
  await expectResponse(await remove("2"), 404);
  await expectResponse(await remove("1", "https://different.test"), 403);
  assert.deepEqual(upstream, []);
  state.remoteLists[0].providerOwnerUserId = "other-owner";
  await expectResponse(await remove(), 403);
  assert.deepEqual(upstream, ["read"]);
  state.remoteLists[0].providerOwnerUserId = platformOwner;
  const removeRemote = platform.deletePlaylist;
  platform.deletePlaylist = async (input) => {
    await removeRemote(input);
    throw platformError(504, "PLATFORM_TIMEOUT");
  };
  await expectResponse(await remove(), 204);
  assert.deepEqual(snapshots[0].removedProviderIds, ["cloud"]);
  assert.deepEqual(state.local, []);
});

test("platform favorites require the target playlist and use authoritative readback", async (t) => {
  const { handlers, request, state, upstream, snapshots } = fixture(
    t,
    "netease",
  );
  const song = track("netease", "42");
  const put = (present: boolean) =>
    handlers.favorite(
      request("PUT", "/favorites/x", { present, track: song }),
      song.id,
    );
  assert.match(
    JSON.stringify(await expectResponse(await put(true), 409)),
    /FAVORITE_PLAYLIST_MISSING/,
  );
  state.remoteLists.push(playlist("netease", "liked", "我喜欢"));
  await expectResponse(await put(true), 200);
  await expectResponse(await put(true), 200);
  assert.deepEqual(snapshots.at(-1)?.favoriteTrackIds, [song.id]);
  assert.equal(upstream.filter((call) => call === "favorite").length, 1);
  await expectResponse(await put(false), 200);
  assert.deepEqual(state.favorites, []);
  assert.deepEqual(snapshots.at(-1)?.items[0].members, []);
});

test("QQ hearts write only locally and read-only playlist sync preserves them", async (t) => {
  const { handlers, request, state, upstream, snapshots } = fixture(t, "qq", [
    playlist("qq", "cloud", "QQ 歌单"),
  ]);
  const song = track("qq", "MID123");
  const put = (present: boolean) =>
    handlers.favorite(
      request("PUT", "/favorites/x", {
        present,
        ...(present ? { track: song } : {}),
      }),
      song.id,
    );
  await expectResponse(
    await handlers.create(request("POST", "/playlists", { title: "测试" })),
    405,
  );
  await expectResponse(
    await handlers.remove(request("DELETE", "/playlists/1"), "1"),
    405,
  );
  assert.deepEqual(await expectResponse(await put(true), 200), {
    trackId: song.id,
    present: true,
  });
  assert.deepEqual(upstream, []);
  await expectResponse(
    await handlers.sync(request("POST", "/playlists/sync")),
    200,
  );
  assert.equal(snapshots[0].favoriteTrackIds, undefined);
  assert.deepEqual(state.favorites, [song.id]);
  assert.deepEqual(await expectResponse(await put(false), 200), {
    trackId: song.id,
    present: false,
  });
  assert.deepEqual(state.favorites, []);
  assert.deepEqual(upstream, ["read"]);
});
