import assert from "node:assert/strict";
import test from "node:test";
import { accountStore } from "@/features/auth/useAccountState";
import { toggleFavorite } from "@/features/favorites/remoteFavoriteApi";
import type { SessionView, Track } from "@/shared/contracts";
import sample from "./http.json";

test("serializes rapid hearts per provider and rolls back only the failed intent", async (t) => {
  const a = sample.track as Track;
  const b = sample.kugouMember.track as Track;
  accountStore.setState({
    session: sample.zeroSession as SessionView,
    isHydrated: true,
    generation: new AbortController().signal,
  });
  const changes: boolean[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (path: string, init: RequestInit) => {
      const { present, track } = JSON.parse(String(init.body));
      assert.equal(path, "/api/v1/favorites/" + encodeURIComponent(track.id));
      if (track.id === a.id) {
        changes.push(present);
        if (changes.length === 3) return Response.json({}, { status: 503 });
      }
      return Response.json({ trackId: track.id, present });
    },
  );
  await Promise.all([
    toggleFavorite(a),
    toggleFavorite(b),
    toggleFavorite(a),
    toggleFavorite(a),
  ]);
  assert.deepEqual(changes, [true, false, true]);
  assert.deepEqual(accountStore.getState().favoriteTracks, [b]);
  await toggleFavorite(a);
  assert.deepEqual(accountStore.getState().favoriteTrackIds, [a.id, b.id]);
});
