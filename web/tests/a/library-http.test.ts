import assert from "node:assert/strict";
import Module, { createRequire } from "node:module";
import { test, type TestContext } from "node:test";
import type { Track } from "@/shared/contracts";

const testRequire = createRequire(__filename);
const marker = testRequire.resolve("server-only");
testRequire.cache[marker] ??= Object.assign(new Module(marker), {
  loaded: true,
});

const { GET: getPlaylists }: typeof import("@/app/api/v1/playlists/route") =
  testRequire("../../src/app/api/v1/playlists/route");
const { GET: getPlaylist }: typeof import("@/app/api/v1/playlists/[id]/route") =
  testRequire("../../src/app/api/v1/playlists/[id]/route");
const { GET: getFavorites }: typeof import("@/app/api/v1/favorites/route") =
  testRequire("../../src/app/api/v1/favorites/route");
const {
  PUT: putFavorite,
}: typeof import("@/app/api/v1/favorites/[trackId]/route") = testRequire(
  "../../src/app/api/v1/favorites/[trackId]/route",
);
const { POST: create }: typeof import("@/app/api/v1/playlists/route") =
  testRequire("../../src/app/api/v1/playlists/route");
const {
  PATCH: rename,
  DELETE: remove,
}: typeof import("@/app/api/v1/playlists/[id]/route") = testRequire(
  "../../src/app/api/v1/playlists/[id]/route",
);
const {
  POST: addMember,
}: typeof import("@/app/api/v1/playlists/[id]/members/route") = testRequire(
  "../../src/app/api/v1/playlists/[id]/members/route",
);
const {
  DELETE: removeMember,
}: typeof import("@/app/api/v1/playlists/[id]/members/[memberId]/route") =
  testRequire("../../src/app/api/v1/playlists/[id]/members/[memberId]/route");

const site = "https://a05.example.test";
const backend = "http://127.0.0.1:18005";
const requestId = "a05-test";
const track: Track = {
  id: "netease:MTIz",
  provider: "netease",
  providerTrackKey: "123",
  title: "测试曲目",
  artists: ["测试艺人"],
  album: null,
  coverUrl: null,
  durationMs: 120_000,
  providerData: { example: true, empty: null },
};
process.env.APP_PUBLIC_ORIGIN = site;
process.env.APP_INTERNAL_BASE_URL = backend;
process.env.APP_INTERNAL_TOKEN = "a05-test-token";

function request(
  path: string,
  options: {
    revision?: string;
    body?: unknown;
    origin?: string;
    method?: string;
  } = {},
) {
  const headers = new Headers({
    Cookie: "lunarchant_session=fixture-session; other=private",
    "X-Request-Id": requestId,
    "X-Account-Id": "1",
    "X-Session-Revision": options.revision ?? "3",
  });
  const isWrite = options.body !== undefined || options.method === "DELETE";
  if (isWrite) {
    headers.set("Origin", options.origin ?? site);
    headers.set("Content-Type", "application/json");
  }
  return new Request(`${site}/api/v1${path}`, {
    headers,
    method: options.method ?? (isWrite ? "PUT" : "GET"),
    body: isWrite ? JSON.stringify(options.body) : undefined,
  });
}

type Call = { path: string; method: string; body: unknown };

function useBackend(t: TestContext, respond: (call: Call) => Response) {
  const resourceCalls: Call[] = [];
  t.mock.method(globalThis, "fetch", async (url: URL, init: RequestInit) => {
    assert.equal(url.origin, backend);
    assert.equal(init.cache, "no-store");
    const headers = new Headers(init.headers);
    assert.equal(headers.get("Authorization"), "Bearer a05-test-token");
    assert.equal(headers.get("X-Session-Token"), "fixture-session");
    assert.equal(headers.get("X-Request-Id"), requestId);
    assert.equal(headers.get("Cookie"), null);
    if (url.pathname === "/internal/v1/session") {
      return Response.json({
        user: {
          id: "1",
          username: "fixture_user",
          storageKey: "fe364453-f2ca-474c-b575-07dd6909ad9f",
        },
        bindingRevision: 1,

        accounts: [],
        revision: 3,
      });
    }
    assert.equal(headers.get("X-Account-Id"), "1");
    assert.equal(headers.get("X-Session-Revision"), "3");
    const call = {
      path: decodeURIComponent(url.pathname),
      method: init.method ?? "GET",
      body: typeof init.body === "string" ? JSON.parse(init.body) : undefined,
    };
    resourceCalls.push(call);
    return respond(call);
  });
  return resourceCalls;
}

async function expectPrivate(response: Response, status: number) {
  assert.equal(response.status, status);
  assert.equal(response.headers.get("Cache-Control"), "private, no-store");
  assert.equal(response.headers.get("X-Request-Id"), requestId);
  return response.json();
}

test("unbound users can create mixed lists, edit duplicates by member ID and update hearts", async (t) => {
  const other: Track = {
    ...track,
    provider: "kugou",
    providerTrackKey: "abc",
    id: "kugou:YWJj",
  };
  const tracks = [track, other, track];
  const playlist = {
    id: "8",
    title: "旅行",
    members: tracks.map((track, i) => ({
      track,
      memberId: String(i + 1),
      providerEntryId: null,
      origin: "LOCAL",
    })),
  };
  const calls = useBackend(t, ({ method, path }) => {
    if (path.endsWith("/playlists") && method === "GET")
      return Response.json({ items: [playlist] });
    if (path.endsWith("/favorites"))
      return Response.json({ trackIds: [track.id], items: [track] });
    if (method === "PUT")
      return Response.json({ trackId: track.id, present: false });
    if (method === "DELETE" && path.endsWith("/playlists/8"))
      return new Response(null, { status: 204 });
    return Response.json(playlist);
  });
  const detail = { params: Promise.resolve({ id: playlist.id }) };
  assert.deepEqual(
    await expectPrivate(await getPlaylists(request("/playlists")), 200),
    { items: [playlist] },
  );
  assert.deepEqual(
    await expectPrivate(
      await getPlaylist(request("/playlists/8"), detail),
      200,
    ),
    playlist,
  );
  assert.deepEqual(
    await expectPrivate(await getFavorites(request("/favorites")), 200),
    { trackIds: [track.id], items: [track] },
  );
  const favorite = "/favorites/" + track.id;
  await expectPrivate(
    await putFavorite(request(favorite, { body: { track, present: false } }), {
      params: Promise.resolve({ trackId: track.id }),
    }),
    200,
  );
  await expectPrivate(
    await create(
      request("/playlists", {
        method: "POST",
        body: { title: " 旅行 ", tracks },
      }),
    ),
    201,
  );
  await expectPrivate(
    await rename(
      request("/playlists/8", { method: "PATCH", body: { title: "晚风" } }),
      detail,
    ),
    200,
  );
  await expectPrivate(
    await addMember(
      request("/playlists/8/members", { method: "POST", body: { track } }),
      detail,
    ),
    200,
  );
  await expectPrivate(
    await addMember(
      request("/playlists/8/members", {
        method: "POST",
        body: { tracks: [track, other] },
      }),
      detail,
    ),
    200,
  );
  await expectPrivate(
    await removeMember(
      request("/playlists/8/members/3", { method: "DELETE" }),
      {
        params: Promise.resolve({ id: "8", memberId: "3" }),
      },
    ),
    200,
  );
  assert.equal(
    (await remove(request("/playlists/8", { method: "DELETE" }), detail))
      .status,
    204,
  );
  assert.deepEqual(calls, [
    { method: "GET", path: "/internal/v1/playlists", body: undefined },
    { method: "GET", path: "/internal/v1/playlists/8", body: undefined },
    { method: "GET", path: "/internal/v1/favorites", body: undefined },
    {
      method: "PUT",
      path: "/internal/v1" + favorite,
      body: { track, present: false },
    },
    {
      method: "POST",
      path: "/internal/v1/playlists",
      body: { title: "旅行", tracks },
    },
    {
      method: "PATCH",
      path: "/internal/v1/playlists/8",
      body: { title: "晚风" },
    },
    {
      method: "POST",
      path: "/internal/v1/playlists/8/members",
      body: { track },
    },
    {
      method: "POST",
      path: "/internal/v1/playlists/8/members",
      body: { tracks: [track, other] },
    },
    {
      method: "DELETE",
      path: "/internal/v1/playlists/8/members/3",
      body: undefined,
    },
    { method: "DELETE", path: "/internal/v1/playlists/8", body: undefined },
  ]);
});

test("A05 rejects malformed identifiers, stale sessions and foreign writes before forwarding a resource call", async (t) => {
  const calls = useBackend(t, () => assert.fail("Unexpected resource call"));
  const path = `/favorites/${track.id}`;
  const ctx = { params: Promise.resolve({ id: "8", trackId: track.id }) };
  const malformed = [
    { present: "false", track },
    { present: true, track: { ...track, id: "netease:NDI" } },
    { present: true, track: { ...track, providerTrackKey: "124" } },
    { present: true, track: { ...track, durationMs: 1.5 } },
    { present: true, track: { ...track, providerData: { nested: {} } } },
  ];
  for (const body of malformed) {
    const result = await putFavorite(request(path, { body }), ctx);
    assert.equal((await expectPrivate(result, 400)).code, "INVALID_REQUEST");
  }
  for (const body of [
    { track, tracks: [track] },
    { tracks: [] },
    { tracks: [track, null] },
  ]) {
    const result = await addMember(
      request("/playlists/8/members", { method: "POST", body }),
      ctx,
    );
    assert.equal((await expectPrivate(result, 400)).code, "INVALID_REQUEST");
  }
  const invalidDetail = {
    params: Promise.resolve({ id: "9223372036854775808" }),
  };
  assert.equal(
    (
      await expectPrivate(
        await getPlaylist(request("/playlists/8"), invalidDetail),
        400,
      )
    ).code,
    "INVALID_REQUEST",
  );
  const crossOrigin = await putFavorite(
    request(path, {
      origin: "https://elsewhere.test",
      body: { present: true, track },
    }),
    ctx,
  );
  assert.equal(
    (await expectPrivate(crossOrigin, 403)).code,
    "ACCOUNT_ACCESS_DENIED",
  );
  const stale = await getPlaylists(request("/playlists", { revision: "2" }));
  assert.equal((await expectPrivate(stale, 409)).code, "ACCOUNT_CHANGED");
  assert.deepEqual(calls, []);
});

test("A05 preserves scoped backend conflicts and missing resources", async (t) => {
  useBackend(t, ({ path }) => {
    const playlist = path.includes("/playlists/");
    return Response.json(
      {
        code: playlist ? "RESOURCE_NOT_FOUND" : "ACCOUNT_CHANGED",
        message: "test response",
        requestId,
        extra: "internal only",
      },
      { status: playlist ? 404 : 409 },
    );
  });
  const missing = await getPlaylist(request("/playlists/8"), {
    params: Promise.resolve({ id: "8" }),
  });
  assert.deepEqual(await expectPrivate(missing, 404), {
    code: "RESOURCE_NOT_FOUND",
    message: "test response",
    requestId,
  });
  const changed = await getFavorites(request("/favorites"));
  assert.deepEqual(await expectPrivate(changed, 409), {
    code: "ACCOUNT_CHANGED",
    message: "test response",
    requestId,
  });
});
