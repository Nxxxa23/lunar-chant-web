import "server-only";

import type { AccountLibrary, Playlist, Track } from "@/shared/contracts";
import { normalizeProviderTrackKey, trackId } from "@/shared/lib/trackContract";
import {
  internalRequest,
  requireActiveAccount,
  type ActiveAccount,
} from "./client";
import { accountResponse, asRecord, invalidRequest, jsonObject } from "./http";

export function checkedPlaylistId(id: string): string {
  if (
    !/^[1-9][0-9]{0,18}$/.test(id) ||
    BigInt(id) > BigInt("9223372036854775807")
  )
    throw invalidRequest();
  return id;
}

export function checkedTrack(id: string, value: unknown): Track {
  const track = asRecord(value);
  const providerData = asRecord(track?.providerData);
  if (
    !track ||
    !providerData ||
    (track.provider !== "netease" &&
      track.provider !== "kugou" &&
      track.provider !== "qq") ||
    typeof track.providerTrackKey !== "string" ||
    !track.providerTrackKey ||
    track.providerTrackKey.length > 255 ||
    normalizeProviderTrackKey(track.provider, track.providerTrackKey) !==
      track.providerTrackKey ||
    (track.provider === "netease" &&
      !/^[0-9]+$/.test(track.providerTrackKey)) ||
    track.id !== id ||
    trackId(track.provider, track.providerTrackKey) !== id ||
    typeof track.title !== "string" ||
    track.title.length > 510 ||
    !Array.isArray(track.artists) ||
    track.artists.some((artist) => typeof artist !== "string") ||
    (track.album !== null &&
      (typeof track.album !== "string" || track.album.length > 510)) ||
    (track.coverUrl !== null &&
      (typeof track.coverUrl !== "string" || track.coverUrl.length > 2048)) ||
    (track.durationMs !== null &&
      (typeof track.durationMs !== "number" ||
        !Number.isSafeInteger(track.durationMs) ||
        track.durationMs < 0)) ||
    Object.values(providerData).some(
      (field) =>
        field !== null &&
        typeof field !== "string" &&
        typeof field !== "boolean" &&
        !(typeof field === "number" && Number.isFinite(field)),
    )
  )
    throw invalidRequest();

  return {
    id,
    provider: track.provider,
    providerTrackKey: track.providerTrackKey,
    title: track.title,
    artists: track.artists,
    album: track.album,
    coverUrl: track.coverUrl,
    durationMs: track.durationMs,
    providerData: providerData as Track["providerData"],
  };
}

export function checkedTrackId(id: string): string {
  const match = /^(netease|kugou|qq):([A-Za-z0-9_-]{1,1020})$/.exec(id);
  if (!match) throw invalidRequest();
  const provider = match[1] as Track["provider"];
  let key: string;
  try {
    key = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      Buffer.from(match[2], "base64url"),
    );
  } catch {
    throw invalidRequest();
  }
  if (
    !key ||
    key.length > 255 ||
    normalizeProviderTrackKey(provider, key) !== key ||
    (provider === "netease" && !/^[0-9]+$/.test(key)) ||
    trackId(provider, key) !== id
  )
    throw invalidRequest();
  return id;
}

export function scopedLibraryRequest<T>(
  auth: ActiveAccount,
  path: string,
  json?: unknown,
) {
  return internalRequest<T>(path, {
    method: json === undefined ? "GET" : "PUT",
    account: auth,
    sessionToken: auth.sessionToken,
    requestId: auth.requestId,
    json,
  });
}

async function libraryRequest<T>(
  request: Request,
  path: string,
  json?: unknown,
) {
  const auth = await requireActiveAccount(request);
  return Response.json(await scopedLibraryRequest<T>(auth, path, json));
}

export function getPlaylists(request: Request) {
  return accountResponse(request, () =>
    libraryRequest<{ items: Playlist[] }>(request, "/playlists"),
  );
}

export function getPlaylist(request: Request, id: string) {
  return accountResponse(request, () =>
    libraryRequest<Playlist>(request, `/playlists/${checkedPlaylistId(id)}`),
  );
}

export function putSnapshotTrack(
  request: Request,
  id: string,
  trackId: string,
) {
  return accountResponse(request, async () => {
    const playlistId = checkedPlaylistId(id);
    const body = await jsonObject(request);
    if (body.present !== true) throw invalidRequest();
    const track = checkedTrack(trackId, body.track);
    return libraryRequest<{ playlist: Playlist; present: true }>(
      request,
      `/playlist-snapshots/${playlistId}/tracks/${encodeURIComponent(track.id)}`,
      { present: true, track },
    );
  });
}

export function getFavorites(request: Request) {
  return accountResponse(request, () =>
    libraryRequest<{ trackIds: string[] }>(request, "/favorites"),
  );
}

export function getLibrary(request: Request) {
  return accountResponse(request, () =>
    libraryRequest<AccountLibrary>(request, "/me/library"),
  );
}

export function putLibraryTrack(request: Request, trackId: string) {
  return accountResponse(request, async () => {
    const body = await jsonObject(request);
    const track = checkedTrack(trackId, body.track);
    return libraryRequest<Track>(
      request,
      `/me/library/tracks/${encodeURIComponent(track.id)}`,
      { track },
    );
  });
}
