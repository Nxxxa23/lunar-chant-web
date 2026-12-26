import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { naturalPlaybackDelta } from "../../src/features/player/listeningHistory";
import { usePlayerStore } from "../../src/features/player/playerStore";
import {
  getPlaybackScope,
  setPlaybackAccount,
} from "../../src/features/player/playbackPersistence";
import { loadTrackLyricsForSession } from "../../src/features/player/playerLyricsApi";
import { resolveMedia } from "../../src/features/player/playerApi";
import {
  fromProviderTrack,
  toViewTrack,
} from "../../src/shared/lib/trackContract";

const user = {
  id: "1",
  username: "fixture",
  storageKey: "fe364453-f2ca-474c-b575-07dd6909ad9f",
};
const netease = {
  id: "11",
  provider: "netease" as const,
  providerUserId: "12",
  nickname: "网易",
  avatarUrl: null,
  vip: false,
  authorizationStatus: "AUTHORIZED" as const,
  credentialVersion: "1",
};
const kugou = { ...netease, id: "12", provider: "kugou" as const };
beforeEach(() => {
  setPlaybackAccount(user, 2, [netease, kugou], () => {});
  usePlayerStore.getState().resetAccount();
});
const tracks = ["1", "2"].map((key) =>
  toViewTrack({
    id: "netease:" + key,
    provider: "netease",
    providerTrackKey: key,
    title: key,
    artists: [],
    album: null,
    coverUrl: null,
    durationMs: 100_000,
    providerData: {},
  }),
);

test("sequence wraps, repeat-one restarts, shuffle skips the current track", () => {
  const store = usePlayerStore.getState();
  store.resetAccount();
  store.playTrack(tracks[1], tracks);
  store.next();
  assert.equal(usePlayerStore.getState().currentTrack?.id, tracks[0].id);
  store.setPlayMode("shuffle");
  store.next();
  assert.equal(usePlayerStore.getState().currentTrack?.id, tracks[1].id);
  store.setPlayMode("repeat-one");
  store.seek(40);
  store.next();
  assert.equal(usePlayerStore.getState().currentTrack?.id, tracks[1].id);
  assert.equal(usePlayerStore.getState().currentTime, 0);
});

test("listening increments only for natural forward movement", () => {
  assert.equal(naturalPlaybackDelta(null, 7), 0);
  assert.equal(naturalPlaybackDelta(4, 4.5), 0.5);
  assert.equal(naturalPlaybackDelta(4, 30), 0);
  assert.equal(naturalPlaybackDelta(4, 0), 0);
});

test("duplicate entries use their own positions, skip expired items and stop if all are unavailable", () => {
  const player = usePlayerStore.getState();
  const state = usePlayerStore.getState;
  const kg = {
    ...tracks[0],
    source: "kugou" as const,
    id: "kugou:YWJj",
    kugouHash: "abc",
  };
  const queue = [tracks[0], kg, tracks[0], tracks[1]];
  player.playTrack(tracks[0], queue, 2);
  assert.equal(state().queueIndex, 2);
  player.next();
  assert.equal(state().queueIndex, 3);
  player.previous();
  assert.equal(state().queueIndex, 2);
  player.previous();
  assert.equal(state().queueIndex, 1);
  const scope = getPlaybackScope()!;
  scope.bindings = [
    netease,
    { ...kugou, authorizationStatus: "REAUTH_REQUIRED" },
  ];
  player.skipUnavailable();
  assert.equal(state().queueIndex, 2);
  player.previous();
  assert.equal(state().queueIndex, 0);
  player.seek(3);
  player.next();
  assert.equal(state().currentTime, 0);
  assert.equal(state().queueIndex, 2);
  player.setPlayMode("shuffle");
  for (let i = 0; i < 20; i++) {
    const index = state().queueIndex;
    player.next();
    assert.notEqual(state().queueIndex, 1);
    assert.notEqual(state().queueIndex, index);
  }
  scope.bindings = [];
  player.next();
  assert.equal(state().isPlaying, false);
  assert.equal(state().queue.length, 4);
  player.playTrack(kg, queue, 1);
  assert.equal(state().isPlaying, false);
  scope.bindings = [netease, kugou];
  player.setPlayMode("repeat-one");
  player.playTrack(kg, queue, 1);
  scope.bindings = [netease];
  player.skipUnavailable();
  assert.equal(state().isPlaying, false);
  assert.equal(state().queueIndex, 1);
});
test("restoring a duplicate queue keeps the selected entry, time and mute state but never auto-plays", () => {
  const player = usePlayerStore.getState();
  const song = fromProviderTrack("netease", tracks[0])!;
  player.hydratePlaybackState({
    currentTrack: song,
    queue: [song, song],
    queueIndex: 1,
    currentTimeMs: 16523,
    volume: 0.42,
    muted: true,
    mode: "shuffle",
  });
  const current = usePlayerStore.getState();
  assert.equal(current.queueIndex, 1);
  assert.equal(current.currentTime, 16.523);
  assert.equal(current.muted, true);
  assert.equal(current.volume, 0.42);
  assert.equal(current.isPlaying, false);
  player.toggleMute();
  assert.equal(usePlayerStore.getState().muted, false);
});
test("source and lyric caches are isolated by binding version and ignore late results", async (t) => {
  let calls = 0;
  const scope = getPlaybackScope()!;
  const song = fromProviderTrack("netease", tracks[0])!;
  t.mock.method(
    globalThis,
    "fetch",
    async (path: string, init: RequestInit) => {
      const version = new Headers(init.headers).get("X-Credential-Version");
      calls++;
      if (version === "3") scope.bindings = [netease];
      return Response.json(
        path.endsWith("/lyrics")
          ? { lines: [{ time: 0, text: version }] }
          : {
              mediaUrl: "/media/" + version,
              expiresAt: new Date(Date.now() + 60000).toISOString(),
              durationMs: 1000,
            },
      );
    },
  );
  const read = () =>
    Promise.all([
      resolveMedia(song, scope.account),
      loadTrackLyricsForSession(tracks[0], scope.account),
    ]);
  await read();
  scope.bindings = [netease];
  await read();
  assert.equal(calls, 2);
  scope.bindings = [{ ...netease, credentialVersion: "2" }];
  const [source, lyrics] = await read();
  assert.equal(source.mediaUrl, "/media/2");
  assert.equal(lyrics[0].text, "2");
  assert.equal(calls, 4);
  scope.bindings = [{ ...netease, credentialVersion: "3" }];
  await assert.rejects(resolveMedia(song, scope.account), {
    name: "AbortError",
  });
});
