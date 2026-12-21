import assert from "node:assert/strict";
import { test } from "node:test";
import type { PlatformPlaylist, Track } from "../../src/shared/contracts";
import {
  findFavoritePlaylist,
  setMembership,
} from "../../src/server/platform/playlists";
import { PlatformError } from "../../src/server/platform/request";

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
