import assert from "node:assert/strict";
import Module, { createRequire } from "node:module";
import { test, type TestContext } from "node:test";
import type { AccountSummary, SessionView } from "@/shared/contracts";

const routeRequire = createRequire(__filename);
const marker = routeRequire.resolve("server-only");
routeRequire.cache[marker] ??= Object.assign(new Module(marker), {
  loaded: true,
});
const search: typeof import("@/app/api/v1/music/search/route") = routeRequire(
  "../../src/app/api/v1/music/search/route",
);
const recommend: typeof import("@/app/api/v1/music/recommendations/route") =
  routeRequire("../../src/app/api/v1/music/recommendations/route");
const history: typeof import("@/app/api/v1/me/search-history/route") =
  routeRequire("../../src/app/api/v1/me/search-history/route");
const sdk = routeRequire("@neteasecloudmusicapienhanced/api");

const origin = "https://site.example.test";
const backend = "http://127.0.0.1:18117";
process.env.APP_PUBLIC_ORIGIN = origin;
process.env.APP_INTERNAL_BASE_URL = backend;
process.env.APP_INTERNAL_TOKEN = "fixture-internal";
const queryPath = "/music/search?provider=netease&q=晴天";
const recommendPath = "/music/recommendations?provider=netease";
const historyPath = "/me/search-history";

function request(path: string, method = "GET", body?: object) {
  return new Request(origin + "/api/v1" + path, {
    headers: {
      Cookie: "lunarchant_session=session",
      "X-Account-Id": "21",
      "X-Session-Revision": "2",
      "X-Request-Id": "discovery",
      Origin: origin,
    },
    method,
    body: body && JSON.stringify(body),
  });
}

function fixture(t: TestContext) {
  const binding: AccountSummary = {
    id: "311",
    provider: "netease",
    providerUserId: "765",
    nickname: "测试",
    avatarUrl: null,
    vip: false,
    authorizationStatus: "AUTHORIZED",
    credentialVersion: "1",
  };
  const session: SessionView = {
    user: { id: "21", username: "site", storageKey: "fixture-test" },
    revision: 2,
    bindingRevision: 0,
    accounts: [],
  };
  const calls: { path: string; method: string; q?: string }[] = [];
  t.mock.method(globalThis, "fetch", async (url: URL, init: RequestInit) => {
    assert.equal(url.origin, backend);
    const headers = new Headers(init.headers);
    assert.equal(headers.get("X-Session-Token"), "session");
    assert.equal(headers.get("Cookie"), null);
    const path = url.pathname.replace("/internal/v1", "");
    if (path === "/session") return Response.json(session);
    assert.equal(headers.get("X-Account-Id"), session.user?.id);
    assert.equal(headers.get("X-Session-Revision"), "2");
    const call = {
      path,
      method: init.method ?? "GET",
      q: init.body
        ? JSON.parse(String(init.body)).q
        : (url.searchParams.get("q") ?? undefined),
    };
    calls.push(call);
    if (path === "/session/credential") {
      assert.equal(url.searchParams.get("provider"), "netease");
      assert.equal(headers.get("X-Platform-Account-Id"), binding.id);
      assert.equal(
        headers.get("X-Credential-Version"),
        binding.credentialVersion,
      );
      return Response.json({
        provider: "netease",
        accountId: binding.id,
        credentialVersion: binding.credentialVersion,
        credential: "MUSIC_U=test",
      });
    }
    assert.equal(path, historyPath);
    return Response.json({ items: call.q ? [call.q] : [] });
  });
  return { binding, session, calls };
}

test("site sign-in alone permits public search without history writes or platform credentials", async (t) => {
  const { session, binding, calls } = fixture(t);
  const cloud = t.mock.method(sdk, "cloudsearch", async () => ({
    body: {
      code: 200,
      result: { songCount: 1, songs: [{ id: 5, name: "晴天" }] },
    },
  }));
  const first = await search.GET(request(queryPath));
  assert.equal(first.status, 200);
  assert.equal(first.headers.get("Cache-Control"), "private, no-store");
  assert.deepEqual(cloud.mock.calls[0].arguments, [
    { cookie: "", keywords: "晴天", limit: 20, offset: 0 },
  ]);
  assert.equal((await first.json()).items[0].provider, "netease");
  binding.authorizationStatus = "REAUTH_REQUIRED";
  session.accounts = [binding];
  assert.equal((await search.GET(request(queryPath))).status, 200);
  const visitor = request(queryPath);
  visitor.headers.delete("Cookie");
  assert.equal((await search.GET(visitor)).status, 401);
  assert.equal(cloud.mock.callCount(), 2);
  assert.deepEqual(calls, []);
});

test("search rejects malformed, duplicate and ambiguous query parameters", async (t) => {
  fixture(t);
  const cloud = t.mock.method(sdk, "cloudsearch", async () =>
    assert.fail("unexpected query"),
  );
  for (const path of [
    "/music/search?q=晴天",
    "/music/search?provider=unknown&q=晴天",
    "/music/search?provider=netease&q= ",
    "/music/search?provider=netease&q=" + "a".repeat(101),
    ...[
      "limit=0",
      "limit=51",
      "limit=2.5",
      "limit=",
      "limit=1e1",
      "q=另一首",
      "provider=kugou",
      "cursor=",
    ].map((suffix) => queryPath + "&" + suffix),
  ])
    assert.equal((await search.GET(request(path))).status, 400, path);
  assert.equal(cloud.mock.callCount(), 0);
});

test("search history forwards a trimmed keyword, a single deletion and explicit clear-all", async (t) => {
  const { calls } = fixture(t);
  const q = "晴天 & Summer+";
  assert.equal((await history.GET(request(historyPath))).status, 200);
  const saved = await history.POST(
    request(historyPath, "POST", { q: "  " + q + " ", provider: "netease" }),
  );
  assert.deepEqual(await saved.json(), { items: [q] });
  assert.equal(
    (
      await history.DELETE(
        request(historyPath + "?q=" + encodeURIComponent(q), "DELETE"),
      )
    ).status,
    200,
  );
  assert.equal(
    (await history.DELETE(request(historyPath, "DELETE"))).status,
    200,
  );
  assert.deepEqual(calls, [
    { path: historyPath, method: "GET", q: undefined },
    { path: historyPath, method: "POST", q },
    { path: historyPath, method: "DELETE", q },
    { path: historyPath, method: "DELETE", q: undefined },
  ]);
});

test("invalid or cross-origin history requests never clear keywords", async (t) => {
  const { calls } = fixture(t);
  for (const q of [true, 0, " ", "q".repeat(101)]) {
    assert.equal(
      (await history.POST(request(historyPath, "POST", { q }))).status,
      400,
    );
  }
  for (const suffix of ["?q=", "?query=abc", "?q=a&q=b"]) {
    assert.equal(
      (await history.DELETE(request(historyPath + suffix, "DELETE"))).status,
      400,
    );
  }
  const foreign = request(historyPath, "DELETE");
  foreign.headers.set("Origin", "https://elsewhere.example.test");
  assert.equal((await history.DELETE(foreign)).status, 403);
  assert.deepEqual(calls, []);
});

test("recommendations validate authorization before cache hits, key by user and credential, and reject late results", async (t) => {
  const { session, binding, calls } = fixture(t);
  const daily = t.mock.method(sdk, "recommend_songs", async () => ({
    body: { code: 200, data: { dailySongs: [{ id: 5, name: "晴天" }] } },
  }));
  t.mock.method(sdk, "personalized_newsong", async () => ({
    body: { code: 200, result: [{ song: { id: 7, name: "七里香" } }] },
  }));
  const load = () => recommend.GET(request(recommendPath));
  assert.equal((await load()).status, 409);
  session.accounts = [binding];
  assert.equal((await load()).status, 200);
  assert.equal((await load()).status, 200);
  assert.equal(daily.mock.callCount(), 1);
  binding.authorizationStatus = "REAUTH_REQUIRED";
  assert.equal((await load()).status, 409);
  binding.authorizationStatus = "AUTHORIZED";
  binding.credentialVersion = "2";
  assert.equal((await load()).status, 200);
  assert.equal(daily.mock.callCount(), 2);
  binding.id = "312";
  assert.equal((await load()).status, 200);
  assert.equal(daily.mock.callCount(), 3);
  const stale = request(recommendPath);
  stale.headers.set("X-Platform-Account-Id", "311");
  stale.headers.set("X-Credential-Version", "2");
  assert.equal((await recommend.GET(stale)).status, 409);
  session.user!.id = "22";
  const other = request(recommendPath);
  other.headers.set("X-Account-Id", "22");
  assert.equal((await recommend.GET(other)).status, 200);
  assert.equal(daily.mock.callCount(), 4);
  session.user!.id = "21";
  binding.credentialVersion = "3";
  daily.mock.mockImplementationOnce(async () => {
    binding.credentialVersion = "4";
    return {
      body: { code: 200, data: { dailySongs: [{ id: 5, name: "晴天" }] } },
    };
  });
  assert.equal((await load()).status, 409);
  assert.equal(
    calls.filter(({ path }) => path === "/session/credential").length,
    5,
  );
});
