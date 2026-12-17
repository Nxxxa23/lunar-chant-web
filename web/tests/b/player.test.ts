import assert from "node:assert/strict";
import { test } from "node:test";
import { naturalPlaybackDelta } from "../../src/features/player/listeningHistory";
import { usePlayerStore } from "../../src/features/player/playerStore";
import { toViewTrack } from "../../src/shared/lib/trackContract";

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
