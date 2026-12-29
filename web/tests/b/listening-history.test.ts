import assert from "node:assert/strict";
import { beforeEach, test, type TestContext } from "node:test";
import type {
  HistoryEvent,
  HistoryItem,
  HistoryPage,
  Track,
} from "@/shared/contracts";
import {
  createListeningHistory,
  flushListeningHistory,
  naturalPlaybackDelta,
} from "@/features/player/listeningHistory";
import { setPlaybackAccount } from "@/features/player/playbackPersistence";
import {
  mergeHistory,
  readHistorySummary,
  readRecentHistory,
} from "@/features/music/historyApi";

const user = { id: "1", username: "fixture", storageKey: "fixture-key" };
const track: Track = {
  id: "netease:MTIz",
  provider: "netease",
  providerTrackKey: "123",
  title: "曲目",
  artists: [],
  album: null,
  coverUrl: null,
  durationMs: 180000,
  providerData: {},
};
const url = "/api/v1/media/audio/fixture";
beforeEach(() => {
  setPlaybackAccount(user, 2, [], () => {});
});

function capture(
  t: TestContext,
  respond?: (event: HistoryEvent) => Response | Promise<Response>,
) {
  const events: HistoryEvent[] = [];
  const paths: string[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (path: string, init: RequestInit) => {
      assert.equal(init.method, "PUT");
      assert.equal(new Headers(init.headers).get("X-Account-Id"), "1");
      assert.equal(init.keepalive, true);
      paths.push(path);
      const event: HistoryEvent = JSON.parse(String(init.body));
      events.push(event);
      if (respond) return respond(event);
      return Response.json({ seq: event.seq, listenedMs: event.listenedMs });
    },
  );
  return { events, paths };
}

test("one event survives pause, buffering, seek and ticket renewal without counting skipped media", async (t) => {
  const { events, paths } = capture(t);
  let time = 0;
  const history = createListeningHistory(track, url, () => time);
  history.resume(0);
  history.tick((time = 1.5));
  history.suspend((time = 1.7));
  await history.flush();
  history.tick((time = 12));
  history.resume((time = 12));
  history.suspend((time = 12.3));
  history.suspend(null);
  history.tick((time = 50));
  history.resume((time = 50));
  history.suspend((time = 51));
  await history.flush();
  history.resume((time = 51));
  history.tick((time = 52));
  await history.finish();
  assert.deepEqual(
    events.map(({ seq, listenedMs }) => [seq, listenedMs]),
    [
      [0, 0],
      [1, 1700],
      [2, 3000],
      [3, 4000],
    ],
  );
  assert.equal(events[0].mediaUrl, url);
  assert.ok(events.slice(1).every((event) => !("mediaUrl" in event)));
  assert.equal(new Set(events.map((event) => event.playedAt)).size, 1);
  assert.equal(new Set(paths).size, 1);
  assert.equal(naturalPlaybackDelta(0, 10, 10), 10);
  assert.equal(naturalPlaybackDelta(0, 10, 1), 0);
});

test("repeat-one creates distinct event IDs and logout drains both the previous and current event", async (t) => {
  const { events, paths } = capture(t);
  const first = createListeningHistory(track, url, () => 1.2);
  first.resume(0);
  void first.finish();
  const second = createListeningHistory(track, url, () => 0.75);
  second.resume(0);
  await flushListeningHistory();
  const ids = [...new Set(paths)];
  assert.equal(ids.length, 2);
  assert.deepEqual(
    ids.map((id) =>
      events
        .filter((_, i) => paths[i] === id)
        .map((e) => [e.seq, e.listenedMs]),
    ),
    [
      [
        [0, 0],
        [1, 1200],
      ],
      [
        [0, 0],
        [1, 750],
      ],
    ],
  );
  await second.finish();
  assert.equal(events.length, 4);
});

test("network retries preserve the full failed payload and advance only after acknowledgment", async (t) => {
  let rejectOnce = true;
  const { events, paths } = capture(t, (event) => {
    if (event.seq === 1 && rejectOnce) {
      rejectOnce = false;
      return Response.json(
        { code: "SERVICE_UNAVAILABLE", message: "retry", requestId: "1" },
        { status: 503 },
      );
    }
    return Response.json({ seq: event.seq, listenedMs: event.listenedMs });
  });
  let time = 0;
  const history = createListeningHistory(track, url, () => time);
  history.resume(0);
  history.tick((time = 1.1));
  await history.flush();
  history.tick((time = 2.2));
  await history.finish();
  assert.deepEqual(events[1], events[2]);
  assert.deepEqual(
    events.map(({ seq, listenedMs }) => [seq, listenedMs]),
    [
      [0, 0],
      [1, 1100],
      [1, 1100],
      [2, 2200],
    ],
  );
  assert.equal(new Set(paths).size, 1);
});

test("a dropped connection retries registration before sending the accumulated time", async (t) => {
  let offline = true;
  const { events, paths } = capture(t, (event) => {
    if (offline) throw new TypeError("Failed to fetch");
    return Response.json({ seq: event.seq, listenedMs: event.listenedMs });
  });
  const history = createListeningHistory(track, url, () => 2);
  history.resume(0);
  await history.flush();
  offline = false;
  await history.finish();
  assert.equal(new Set(paths).size, 1);
  assert.deepEqual(events.at(-2), events[0]);
  assert.equal(events.at(-1)?.seq, 1);
  assert.equal(events.at(-1)?.listenedMs, 2000);
});

test("a rejected registration stops sending progress", async (t) => {
  const { events } = capture(t, () => new Response(null, { status: 409 }));
  const history = createListeningHistory(track, url, () => 2);
  history.resume(0);
  await history.finish();
  await flushListeningHistory();
  assert.equal(events.length, 1);
});

test("an old account cannot publish progress after an in-flight start returns", async (t) => {
  let resolve!: (response: Response) => void;
  const late = new Promise<Response>((done) => {
    resolve = done;
  });
  const { events } = capture(t, () => late);
  const history = createListeningHistory(track, url, () => 2);
  history.resume(0);
  await Promise.resolve();
  assert.equal(events.length, 1);
  setPlaybackAccount({ ...user, id: "2" }, 1, [], () => {});
  resolve(Response.json({ seq: 0 }));
  await history.finish();
  assert.equal(events.length, 1);
});

test("timeline merges by event ID, keeps repeated plays and preserves loaded pages on a refresh", () => {
  const row = (eventId: string): HistoryItem => ({
    eventId,
    track,
    playedAt: "2026-01-03T04:05:06Z",
    sourceName: "旧账号",
  });
  const page = (ids: string[], nextCursor: string | null): HistoryPage => ({
    items: ids.map(row),
    nextCursor,
  });
  const first = page(["a", "b"], "first");
  const more = mergeHistory(first, page(["b", "c", "d"], "next"), true);
  assert.deepEqual(more, page(["a", "b", "c", "d"], "next"));
  const refreshed = mergeHistory(more, page(["e", "a"], "new"));
  assert.deepEqual(refreshed, page(["e", "a", "b", "c", "d"], "next"));
  assert.equal(mergeHistory(more, page(["d"], "next"), true).nextCursor, null);
  assert.deepEqual(
    mergeHistory(more, page(["x", "y"], "other")),
    page(["x", "y"], "other"),
  );
});

test("history reads request 50 events and only the ranking query takes a provider", async (t) => {
  const calls: URL[] = [];
  t.mock.method(globalThis, "fetch", async (path: string) => {
    calls.push(new URL(path, "https://example.test"));
    return Response.json({});
  });
  const account = { accountId: "1", revision: 2 };
  await readRecentHistory(account, undefined, "cursor");
  await readHistorySummary(account, "kugou");
  assert.equal(calls[0].search, "?limit=50&cursor=cursor");
  assert.equal(calls[1].searchParams.get("provider"), "kugou");
  assert.ok(calls[1].searchParams.get("tz"));
});
