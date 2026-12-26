import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import type { PlatformPlaylist, Track } from "../../src/shared/contracts";
import {
  findFavoritePlaylist,
  setMembership,
} from "../../src/server/platform/playlists";
import { PlatformError } from "../../src/server/platform/request";
import { getNeteaseUserPlaylists } from "../../src/server/platform/neteaseService";

const netease = createRequire(import.meta.url)(
  "@neteasecloudmusicapienhanced/api",
);

const track: Track = {
  id: "kugou:YWJj",
  provider: "kugou",
  providerTrackKey: "abc",
  title: "示例",
  artists: [],
  album: null,
  coverUrl: null,
  durationMs: null,
  providerData: {},
};
const playlist: PlatformPlaylist = {
  provider: "kugou",
  providerPlaylistId: "sample",
  providerOwnerUserId: null,
  globalCollectionId: null,
  title: "我 喜欢",
  description: "",
  coverUrl: null,
  members: [],
};

test("favorite selection prefers an exact title and the active provider", () => {
  const partial: PlatformPlaylist = {
    ...playlist,
    title: "收藏的歌曲",
    members: [{ track, providerEntryId: "entry", origin: "REMOTE" }],
  };
  assert.equal(findFavoritePlaylist("kugou", [partial, playlist]), playlist);
  assert.equal(findFavoritePlaylist("netease", [playlist]), null);
});

test("Kugou removal requires the playlist membership id", async () => {
  await assert.rejects(
    setMembership({
      provider: "kugou",
      credential: "",
      providerPlaylistId: "sample",
      track,
      present: false,
    }),
    (error: unknown) =>
      error instanceof PlatformError &&
      error.code === "PROVIDER_ENTRY_ID_MISSING",
  );
});

test("NetEase reuses the playlist detail tracks and pages through the remaining IDs in order", async (t) => {
  const ids = Array.from({ length: 1003 }, (_, index) => index + 1);
  const list = Array.from({ length: 51 }, (_, index) => ({ id: index + 1 }));
  const listPages: number[] = [];
  const trackPages: string[][] = [];
  t.mock.method(
    netease,
    "user_playlist",
    async ({ offset, limit }: { offset: number; limit: number }) => {
      listPages.push(offset);
      return {
        body: {
          code: 200,
          playlist: list.slice(offset, offset + limit),
          more: offset + limit < list.length,
        },
      };
    },
  );
  t.mock.method(netease, "playlist_detail", async ({ id }: { id: string }) => {
    const members = id === "51" ? ids : [];
    return {
      body: {
        code: 200,
        playlist: {
          trackIds: members.map((id) => ({ id })),
          trackCount: members.length ? members.length + 2 : 0,
          tracks: members
            .slice(0, 2)
            .reverse()
            .map((id) => ({ id, name: "Track " + id })),
        },
      },
    };
  });
  t.mock.method(netease, "song_detail", async ({ ids }: { ids: string }) => {
    const page = ids.split(",");
    trackPages.push(page);
    return {
      body: {
        code: 200,
        songs: page
          .slice()
          .reverse()
          .map((id) => ({ id, name: `Track ${id}` })),
      },
    };
  });

  const playlists = await getNeteaseUserPlaylists("test-cookie", "123");
  assert.deepEqual(listPages, [0, 50]);
  assert.deepEqual(trackPages, [ids.slice(2, 1002).map(String), ["1003"]]);
  assert.equal(playlists.length, 51);
  assert.deepEqual(playlists[0].tracks, []);
  assert.deepEqual(
    playlists[50].tracks.map((track) => track.neteaseId),
    ids.map(String),
  );
});

test("NetEase fails readback when listed tracks cannot be fetched", async (t) => {
  const detail = {
    code: 200,
    playlist: { trackIds: [{ id: 1 }], trackCount: 1, tracks: [] },
  };
  t.mock.method(netease, "user_playlist", async () => ({
    body: { code: 200, playlist: [{ id: 1 }], more: false },
  }));
  t.mock.method(netease, "playlist_detail", async () => ({ body: detail }));
  t.mock.method(netease, "song_detail", async () => {
    throw new Error("upstream unavailable");
  });
  t.mock.method(netease, "playlist_track_all", async () => {
    throw new Error("upstream unavailable");
  });
  t.mock.method(globalThis, "fetch", async (url: string) =>
    new URL(url).pathname.endsWith("/playlist/detail")
      ? Response.json(detail)
      : Response.json({ code: 200, songs: [] }),
  );

  await assert.rejects(getNeteaseUserPlaylists("test-cookie", "123"), {
    code: "NETEASE_PLAYLIST_READ_FAILED",
  });
});

test("NetEase does not treat a missing track ID list as an empty playlist", async (t) => {
  const detail = {
    code: 200,
    playlist: { trackIds: [], trackCount: 2, tracks: [] },
  };
  t.mock.method(netease, "user_playlist", async () => ({
    body: { code: 200, playlist: [{ id: 1 }], more: false },
  }));
  t.mock.method(netease, "playlist_detail", async () => ({ body: detail }));
  t.mock.method(globalThis, "fetch", async () => Response.json(detail));

  await assert.rejects(getNeteaseUserPlaylists("test-cookie", "123"), {
    code: "NETEASE_PLAYLIST_READ_FAILED",
  });
});

test("NetEase reports a platform timeout when playlist readback runs out of time", async (t) => {
  t.mock.method(netease, "user_playlist", async () => ({
    body: { code: 200, playlist: [{ id: 1 }], more: false },
  }));
  t.mock.method(netease, "playlist_detail", async () => {
    throw new PlatformError(504, "PLATFORM_TIMEOUT", "request timed out");
  });
  t.mock.method(
    globalThis,
    "fetch",
    async () => new Response(null, { status: 504 }),
  );

  await assert.rejects(getNeteaseUserPlaylists("test-cookie", "123"), {
    status: 504,
    code: "PLATFORM_TIMEOUT",
  });
});
