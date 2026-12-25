import assert from "node:assert/strict";
import Module, { createRequire } from "node:module";
import { test, type TestContext } from "node:test";
import type { AccountSummary, HistoryEvent, Track } from "@/shared/contracts";

const testRequire = createRequire(__filename);
const marker = testRequire.resolve("server-only");
testRequire.cache[marker] ??= Object.assign(new Module(marker), {
  loaded: true,
});

const { GET: getHistory }: typeof import("@/app/api/v1/history/route") =
  testRequire("../../src/app/api/v1/history/route");
const { GET: getSummary }: typeof import("@/app/api/v1/history/summary/route") =
  testRequire("../../src/app/api/v1/history/summary/route");
const {
  PUT: putEvent,
}: typeof import("@/app/api/v1/history/events/[eventId]/route") = testRequire(
  "../../src/app/api/v1/history/events/[eventId]/route",
);

const site = "https://a08.example.test";
const backend = "http://127.0.0.1:18008";
const requestId = "a08-test";
const eventId = "9dd69550-c900-434d-978a-160873fab148";
const context = { params: Promise.resolve({ eventId }) };
const eventPath = `/history/events/${eventId}`;
const account: AccountSummary = {
  id: "51",
  provider: "netease",
  providerUserId: "23",
  nickname: "测试账号",
  avatarUrl: null,
  vip: false,
  authorizationStatus: "AUTHORIZED",
};
const track: Track = {
  id: "netease:MTIz",
  provider: "netease",
  providerTrackKey: "123",
  title: "测试曲目",
  artists: ["测试艺人"],
  album: null,
  coverUrl: null,
  durationMs: 120_000,
  providerData: {},
};
const input: HistoryEvent = {
  track,
  playedAt: "2026-12-21T08:00:00.000Z",
  listenedMs: 0,
  seq: 0,
};

process.env.APP_PUBLIC_ORIGIN = site;
process.env.APP_INTERNAL_BASE_URL = backend;
process.env.APP_INTERNAL_TOKEN = "a08-test-token";

function request(
  path: string,
  {
    body,
    revision = "3",
    origin = site,
    guest = false,
  }: {
    body?: unknown;
    revision?: string;
    origin?: string;
    guest?: boolean;
  } = {},
) {
  const headers = new Headers({
    "X-Request-Id": requestId,
    "X-Account-Id": account.id,
    "X-Session-Revision": revision,
  });
  if (!guest) headers.set("Cookie", "lunarchant_session=history-fixture");
  if (body !== undefined) {
    headers.set("Origin", origin);
    headers.set("Content-Type", "application/json");
  }
  return new Request(`${site}/api/v1${path}`, {
    method: body === undefined ? "GET" : "PUT",
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function useBackend(
  t: TestContext,
  respond: (url: URL, init: RequestInit) => Response,
) {
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: URL, init: RequestInit) => {
    assert.equal(url.origin, backend);
    assert.equal(init.cache, "no-store");
    const headers = new Headers(init.headers);
    assert.equal(headers.get("Authorization"), "Bearer a08-test-token");
    assert.equal(headers.get("X-Session-Token"), "history-fixture");
    assert.equal(headers.get("X-Request-Id"), requestId);
    assert.equal(headers.get("Cookie"), null);
    if (url.pathname === "/internal/v1/session") {
      return Response.json({
        user: { id: "1", username: "fixture_user" },
        bindingRevision: 1,
        activeAccount: account,
        accounts: [account],
        revision: 3,
      });
    }
    assert.equal(headers.get("X-Account-Id"), account.id);
    assert.equal(headers.get("X-Session-Revision"), "3");
    calls.push(init.method + " " + url.pathname + url.search);
    return respond(url, init);
  });
  return calls;
}

async function expectPrivate(response: Response, status: number) {
  assert.equal(response.status, status);
  assert.equal(response.headers.get("Cache-Control"), "private, no-store");
  assert.equal(response.headers.get("X-Request-Id"), requestId);
  return response.json();
}

test("A08 public routes forward scoped cursor, IANA zone and playback event DTOs", async (t) => {
  const page = {
    items: [{ track, playedAt: input.playedAt }],
    nextCursor: null,
  };
  const summary = { listenedMs: 30_000, playCount: 1, topTracks: [], days: [] };
  const event = { eventId, listenedMs: 0, counted: false, seq: 0 };
  const calls = useBackend(t, (url, init) => {
    if (url.pathname.endsWith("/history")) return Response.json(page);
    if (url.pathname.endsWith("/summary")) {
      assert.equal(url.searchParams.get("tz"), "Etc/GMT+5");
      return Response.json(summary);
    }
    assert.equal(init.method, "PUT");
    assert.deepEqual(JSON.parse(String(init.body)), input);
    return Response.json(event);
  });

  assert.deepEqual(
    await expectPrivate(await getHistory(request("/history")), 200),
    page,
  );
  assert.deepEqual(
    await expectPrivate(
      await getHistory(request("/history?cursor=test-cursor&limit=100")),
      200,
    ),
    page,
  );
  assert.deepEqual(
    await expectPrivate(
      await getSummary(request("/history/summary?tz=Etc%2FGMT%2B5")),
      200,
    ),
    summary,
  );
  assert.deepEqual(
    await expectPrivate(
      await putEvent(request(eventPath, { body: input }), context),
      200,
    ),
    event,
  );
  assert.deepEqual(calls, [
    "GET /internal/v1/history",
    "GET /internal/v1/history?cursor=test-cursor&limit=100",
    "GET /internal/v1/history/summary?tz=Etc%2FGMT%2B5",
    `PUT /internal/v1${eventPath}`,
  ]);
});

test("A08 validates writes and queries and preserves stale-account errors from either guard", async (t) => {
  const conflict = {
    code: "ACCOUNT_CHANGED",
    message: "Account changed.",
    requestId,
  };
  const calls = useBackend(t, () => Response.json(conflict, { status: 409 }));
  for (const body of [
    { ...input, listenedMs: 1 },
    { ...input, seq: 0.5 },
    { ...input, seq: 2_147_483_648 },
    { ...input, playedAt: "2026-02-30T08:00:00Z" },
    { ...input, track: { ...track, id: "netease:MTI0" } },
  ]) {
    assert.equal(
      (
        await expectPrivate(
          await putEvent(request(eventPath, { body }), context),
          400,
        )
      ).code,
      "INVALID_REQUEST",
    );
  }
  await expectPrivate(
    await putEvent(request(eventPath, { body: input }), {
      params: Promise.resolve({ eventId: "event-1" }),
    }),
    400,
  );
  await expectPrivate(await getHistory(request("/history?limit=501")), 400);
  await expectPrivate(
    await getHistory(request("/history?limit=1&limit=2")),
    400,
  );
  await expectPrivate(await getSummary(request("/history/summary")), 400);
  await expectPrivate(
    await getHistory(request("/history", { guest: true })),
    401,
  );
  await expectPrivate(
    await putEvent(
      request(eventPath, { body: input, origin: "https://other.test" }),
      context,
    ),
    403,
  );
  const stale = await putEvent(
    request(eventPath, { body: input, revision: "2" }),
    context,
  );
  assert.equal((await expectPrivate(stale, 409)).code, "ACCOUNT_CHANGED");
  assert.deepEqual(calls, []);
  const changedDuringWrite = await putEvent(
    request(eventPath, { body: input }),
    context,
  );
  assert.deepEqual(await expectPrivate(changedDuringWrite, 409), conflict);
  assert.deepEqual(calls, [`PUT /internal/v1${eventPath}`]);
});
