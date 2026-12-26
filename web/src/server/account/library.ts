import "server-only";

import type { Track } from "@/shared/contracts";
import { normalizeProviderTrackKey, trackId } from "@/shared/lib/trackContract";
import { internalRequest, requireSiteSession } from "./client";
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

function title(value: unknown) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > 510)
    throw invalidRequest();
  return value.trim();
}

function memberTrack(value: unknown) {
  const id = asRecord(value)?.id;
  if (typeof id !== "string") throw invalidRequest();
  return checkedTrack(id, value);
}

async function libraryRequest(
  request: Request,
  path: string,
  json?: unknown,
  status = 200,
) {
  const auth = await requireSiteSession(request);
  const result = await internalRequest(path, {
    method: request.method,
    account: auth,
    sessionToken: auth.sessionToken,
    requestId: auth.requestId,
    json,
  });
  return status === 204
    ? new Response(null, { status })
    : Response.json(result, { status });
}

const playlistPath = (id: string) => "/playlists/" + checkedPlaylistId(id);

export function getPlaylists(request: Request) {
  return accountResponse(request, () => libraryRequest(request, "/playlists"));
}

export function getPlaylist(request: Request, id: string) {
  return accountResponse(request, () =>
    libraryRequest(request, playlistPath(id)),
  );
}

export function createPlaylist(request: Request) {
  return accountResponse(request, async () => {
    const body = await jsonObject(request);
    if (!Array.isArray(body.tracks)) throw invalidRequest();
    return libraryRequest(
      request,
      "/playlists",
      {
        title: title(body.title),
        tracks: body.tracks.map(memberTrack),
      },
      201,
    );
  });
}

export function renamePlaylist(request: Request, id: string) {
  return accountResponse(request, async () => {
    const body = await jsonObject(request);
    return libraryRequest(request, playlistPath(id), {
      title: title(body.title),
    });
  });
}

export function deletePlaylist(request: Request, id: string) {
  return accountResponse(request, () =>
    libraryRequest(request, playlistPath(id), undefined, 204),
  );
}

export function addMember(request: Request, id: string) {
  return accountResponse(request, async () => {
    const body = await jsonObject(request);
    const path = playlistPath(id) + "/members";
    if (body.tracks === undefined) {
      return libraryRequest(request, path, { track: memberTrack(body.track) });
    }
    if (
      body.track !== undefined ||
      !Array.isArray(body.tracks) ||
      !body.tracks.length
    )
      throw invalidRequest();
    return libraryRequest(request, path, {
      tracks: body.tracks.map(memberTrack),
    });
  });
}

export function removeMember(request: Request, id: string, memberId: string) {
  return accountResponse(request, () =>
    libraryRequest(
      request,
      playlistPath(id) + "/members/" + checkedPlaylistId(memberId),
    ),
  );
}

export function getFavorites(request: Request) {
  return accountResponse(request, () => libraryRequest(request, "/favorites"));
}

export function putFavorite(request: Request, id: string) {
  return accountResponse(request, async () => {
    const body = await jsonObject(request);
    if (typeof body.present !== "boolean") throw invalidRequest();
    const track = checkedTrack(id, body.track);
    return libraryRequest(request, "/favorites/" + encodeURIComponent(id), {
      track,
      present: body.present,
    });
  });
}
