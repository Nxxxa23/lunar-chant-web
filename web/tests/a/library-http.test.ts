import assert from "node:assert/strict";
import Module, { createRequire } from "node:module";
import { test, type TestContext } from "node:test";
import type { AccountSummary, Track } from "@/shared/contracts";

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
const { GET: getLibrary }: typeof import("@/app/api/v1/me/library/route") =
  testRequire("../../src/app/api/v1/me/library/route");
const {
  PUT: putLibraryTrack,
}: typeof import("@/app/api/v1/me/library/tracks/[trackId]/route") =
  testRequire("../../src/app/api/v1/me/library/tracks/[trackId]/route");
const {
  PUT: putSnapshotTrack,
}: typeof import("@/app/api/v1/playlist-snapshots/[id]/tracks/[trackId]/route") =
  testRequire(
    "../../src/app/api/v1/playlist-snapshots/[id]/tracks/[trackId]/route",
  );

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
const account: AccountSummary = {
  id: "25",
  provider: "netease",
  providerUserId: "51",
  nickname: "测试账号",
  avatarUrl: null,
  vip: false,
  authorizationStatus: "AUTHORIZED",
};

process.env.APP_PUBLIC_ORIGIN = site;
process.env.APP_INTERNAL_BASE_URL = backend;
process.env.APP_INTERNAL_TOKEN = "a05-test-token";

function request(
  path: string,
  options: { revision?: string; body?: unknown; origin?: string } = {},
) {
  const headers = new Headers({
    Cookie: "lunarchant_session=fixture-session; other=private",
    "X-Request-Id": requestId,
    "X-Account-Id": account.id,
    "X-Session-Revision": options.revision ?? "3",
  });
  const isWrite = options.body !== undefined;
  if (isWrite) {
    headers.set("Origin", options.origin ?? site);
    headers.set("Content-Type", "application/json");
  }
  return new Request(`${site}/api/v1${path}`, {
    headers,
    method: isWrite ? "PUT" : "GET",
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
        user: { id: "1", username: "fixture_user" },
        bindingRevision: 1,
        activeAccount: account,
        accounts: [account],
        revision: 3,
      });
    }
    assert.equal(headers.get("X-Account-Id"), account.id);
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

test("A05 route handlers forward scoped reads and writes with the published response shapes", async (t) => {
  const playlist = {
    id: "8",
    members: [{ track, providerEntryId: null, origin: "LOCAL" }],
  };
  const calls = useBackend(t, ({ path }) => {
    if (path.endsWith("/playlists"))
      return Response.json({ items: [playlist] });
    if (path.endsWith("/playlists/8")) return Response.json(playlist);
    if (path.endsWith("/favorites"))
      return Response.json({ trackIds: [track.id] });
    if (path.endsWith("/me/library")) return Response.json({ items: [track] });
    if (path.includes("/playlist-snapshots/"))
      return Response.json({ playlist, present: true });
    return Response.json(track);
  });
  const detail = { params: Promise.resolve({ id: playlist.id }) };
  const libraryTrack = { params: Promise.resolve({ trackId: track.id }) };
  const snapshotTrack = {
    params: Promise.resolve({ id: playlist.id, trackId: track.id }),
  };
  const libraryPath = `/me/library/tracks/${track.id}`;
  const snapshotPath = `/playlist-snapshots/8/tracks/${track.id}`;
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
    { trackIds: [track.id] },
  );
  assert.deepEqual(
    await expectPrivate(await getLibrary(request("/me/library")), 200),
    { items: [track] },
  );
  assert.deepEqual(
    await expectPrivate(
      await putLibraryTrack(
        request(libraryPath, { body: { track } }),
        libraryTrack,
      ),
      200,
    ),
    track,
  );
  assert.deepEqual(
    await expectPrivate(
      await putSnapshotTrack(
        request(snapshotPath, { body: { present: true, track } }),
        snapshotTrack,
      ),
      200,
    ),
    { playlist, present: true },
  );
  assert.deepEqual(calls, [
    { method: "GET", path: "/internal/v1/playlists", body: undefined },
    { method: "GET", path: "/internal/v1/playlists/8", body: undefined },
    { method: "GET", path: "/internal/v1/favorites", body: undefined },
    { method: "GET", path: "/internal/v1/me/library", body: undefined },
    { method: "PUT", path: `/internal/v1${libraryPath}`, body: { track } },
    {
      method: "PUT",
      path: `/internal/v1${snapshotPath}`,
      body: { present: true, track },
    },
  ]);
});

test("A05 rejects malformed identifiers, stale sessions and foreign writes before forwarding a resource call", async (t) => {
  const calls = useBackend(t, () => assert.fail("Unexpected resource call"));
  const path = `/playlist-snapshots/8/tracks/${track.id}`;
  const ctx = { params: Promise.resolve({ id: "8", trackId: track.id }) };
  const malformed = [
    { present: false, track },
    { present: true, track: { ...track, id: "netease:NDI" } },
    { present: true, track: { ...track, providerTrackKey: "124" } },
    { present: true, track: { ...track, durationMs: 1.5 } },
    { present: true, track: { ...track, providerData: { nested: {} } } },
  ];
  for (const body of malformed) {
    const result = await putSnapshotTrack(request(path, { body }), ctx);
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
  const crossOrigin = await putSnapshotTrack(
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
