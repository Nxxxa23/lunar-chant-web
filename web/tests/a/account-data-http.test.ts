import assert from "node:assert/strict";
import Module, { createRequire } from "node:module";
import { test, type TestContext } from "node:test";
import type { AccountSummary } from "@/shared/contracts";

const routeRequire = createRequire(__filename);
const marker = routeRequire.resolve("server-only");
routeRequire.cache[marker] ??= Object.assign(new Module(marker), {
  loaded: true,
});

const profile: typeof import("@/app/api/v1/me/profile/route") = routeRequire(
  "../../src/app/api/v1/me/profile/route",
);
const playback: typeof import("@/app/api/v1/me/playback-state/route") =
  routeRequire("../../src/app/api/v1/me/playback-state/route");
const settings: typeof import("@/app/api/v1/me/settings/route") = routeRequire(
  "../../src/app/api/v1/me/settings/route",
);
const uiState: typeof import("@/app/api/v1/me/ui-state/route") = routeRequire(
  "../../src/app/api/v1/me/ui-state/route",
);
const assets: typeof import("@/app/api/v1/me/assets/[segment]/route") =
  routeRequire("../../src/app/api/v1/me/assets/[segment]/route");

const account: AccountSummary = {
  id: "15",
  provider: "kugou",
  providerUserId: "41",
  nickname: "验收账号",
  avatarUrl: null,
  vip: false,
  authorizationStatus: "AUTHORIZED",
};
const origin = "https://a11.example.test";
const backend = "http://127.0.0.1:18011";
const assetId = "9dd69550-c900-434d-978a-160873fab148";
const assetUrl = "/api/v1/me/assets/" + assetId;
const requestId = "a11-public";
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aAsUAAAAASUVORK5CYII=",
  "base64",
);

function request(
  path: string,
  method = "GET",
  options: {
    json?: unknown;
    body?: BodyInit;
    omitAccountHeaders?: boolean;
    revision?: string;
    origin?: string;
    cookie?: string;
  } = {},
) {
  const headers = new Headers({
    "X-Request-Id": requestId,
    Cookie: options.cookie ?? "lunarchant_session=a11-fixture",
  });
  if (!options.omitAccountHeaders) {
    headers.set("X-Account-Id", account.id);
    headers.set("X-Session-Revision", options.revision ?? "3");
  }
  if (method !== "GET") headers.set("Origin", options.origin ?? origin);
  if (options.json) headers.set("Content-Type", "application/json");
  return new Request(origin + "/api/v1" + path, {
    method,
    headers,
    body: options.json ? JSON.stringify(options.json) : options.body,
  });
}

function mockBackend(
  t: TestContext,
  respond: (path: string, init: RequestInit) => Response | Promise<Response>,
) {
  const calls: string[] = [];
  const variables = {
    APP_PUBLIC_ORIGIN: origin,
    APP_INTERNAL_BASE_URL: backend,
    APP_INTERNAL_TOKEN: "a11-test-token",
    APP_ASSET_MAX_BYTES: "128",
  };
  Object.assign(process.env, variables);
  t.mock.method(globalThis, "fetch", async (url: URL, init: RequestInit) => {
    assert.equal(url.origin, backend);
    assert.equal(init.cache, "no-store");
    const headers = new Headers(init.headers);
    assert.equal(headers.get("Authorization"), "Bearer a11-test-token");
    assert.equal(headers.get("X-Session-Token"), "a11-fixture");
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
    const path = url.pathname.replace("/internal/v1", "");
    calls.push(`${init.method ?? "GET"} ${path}`);
    return respond(path, init);
  });
  return calls;
}

async function expectResponse(
  response: Response,
  status: number,
  body: unknown,
) {
  assert.equal(response.status, status);
  assert.equal(response.headers.get("Cache-Control"), "private, no-store");
  assert.equal(response.headers.get("X-Request-Id"), requestId);
  assert.deepEqual(await response.json(), body);
}

test("profile and all three versioned resources forward reads and writes with account scope", async (t) => {
  const initial = { version: 0, data: null };
  const identity = {
    accountId: account.id,
    nickname: account.nickname,
    avatarUrl: null,
    avatarAssetId: null,
  };
  const calls = mockBackend(t, (path, init) => {
    const body =
      init.body === undefined ? undefined : JSON.parse(String(init.body));
    if (path === "/me/profile") return Response.json({ ...identity, ...body });
    return Response.json(
      init.method === "GET"
        ? initial
        : { version: body.version + 1, data: body.data },
    );
  });
  await expectResponse(
    await profile.GET(request("/me/profile")),
    200,
    identity,
  );
  const nickname = { nickname: "跨端昵称" };
  await expectResponse(
    await profile.PATCH(request("/me/profile", "PATCH", { json: nickname })),
    200,
    { ...identity, ...nickname },
  );

  const cases = [
    [
      "/me/playback-state",
      playback,
      {
        currentTrack: null,
        queue: [],
        currentTimeMs: 0,
        volume: 0.5,
        mode: "sequence",
      },
    ],
    ["/me/settings", settings, { appearance: { themeMode: "day" } }],
    ["/me/ui-state", uiState, { scrollMemory: { "page:/local": 140 } }],
  ] as const;
  for (const [path, route, data] of cases) {
    await expectResponse(await route.GET(request(path)), 200, initial);
    await expectResponse(
      await route.PUT(request(path, "PUT", { json: { version: 0, data } })),
      200,
      { version: 1, data },
    );
  }
  assert.deepEqual(calls, [
    "GET /me/profile",
    "PATCH /me/profile",
    ...cases.flatMap(([path]) => [`GET ${path}`, `PUT ${path}`]),
  ]);
});

test("multipart and image downloads preserve bytes and forward the active account from the cookie", async (t) => {
  const uploaded = { assetId, kind: "avatar", url: assetUrl };
  const calls = mockBackend(t, async (path, init) => {
    if (path.endsWith("/avatar")) {
      assert.ok(init.body instanceof FormData);
      assert.deepEqual(Array.from(init.body.keys()), ["file"]);
      const file = init.body.get("file");
      assert.ok(file instanceof File);
      assert.deepEqual(Buffer.from(await file.arrayBuffer()), png);
      return Response.json(uploaded, { status: 201 });
    }
    return new Response(png, {
      headers: {
        "Content-Type": "image/png",
        "Content-Length": String(png.length),
      },
    });
  });
  const upload = new FormData();
  upload.append("file", new File([png], "fixture.png", { type: "image/png" }));
  const postContext = { params: Promise.resolve({ segment: "avatar" }) };
  const getContext = { params: Promise.resolve({ segment: assetId }) };
  await expectResponse(
    await assets.POST(
      request("/me/assets/avatar", "POST", { body: upload }),
      postContext,
    ),
    201,
    uploaded,
  );
  const image = await assets.GET(
    request("/me/assets/" + assetId, "GET", { omitAccountHeaders: true }),
    getContext,
  );
  assert.equal(image.status, 200);
  assert.equal(image.headers.get("Content-Type"), "image/png");
  assert.equal(image.headers.get("X-Content-Type-Options"), "nosniff");
  assert.equal(image.headers.get("Cache-Control"), "private, no-store");
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), png);
  assert.deepEqual(calls, [
    "POST /me/assets/avatar",
    "GET /me/assets/" + assetId,
  ]);
});

test("invalid uploads and stale requests stop locally, and resource errors remain intact", async (t) => {
  const conflict = {
    code: "STATE_VERSION_CONFLICT",
    message: "conflict",
    requestId,
  };
  const notFound = {
    code: "RESOURCE_NOT_FOUND",
    message: "not found",
    requestId,
  };
  const calls = mockBackend(t, (path) =>
    path === "/me/settings"
      ? Response.json(conflict, { status: 409 })
      : Response.json(notFound, { status: 404 }),
  );
  const json = { version: 0, data: {} };
  const stale = await settings.PUT(
    request("/me/settings", "PUT", { revision: "2", json }),
  );
  assert.equal(stale.status, 409);
  assert.equal((await stale.json()).code, "ACCOUNT_CHANGED");
  assert.equal(
    (
      await settings.PUT(
        request("/me/settings", "PUT", {
          origin: "https://foreign.example.test",
          json,
        }),
      )
    ).status,
    403,
  );
  assert.equal(
    (await profile.GET(request("/me/profile", "GET", { cookie: "other=1" })))
      .status,
    401,
  );
  const postContext = { params: Promise.resolve({ segment: "background" }) };
  const upload = new FormData();
  upload.set("file", new File([new Uint8Array(129)], "too-large.png"));
  assert.equal(
    (
      await assets.POST(
        request("/me/assets/background", "POST", { body: upload }),
        postContext,
      )
    ).status,
    413,
  );
  upload.set("file", "not a file");
  assert.equal(
    (
      await assets.POST(
        request("/me/assets/background", "POST", { body: upload }),
        postContext,
      )
    ).status,
    400,
  );
  assert.deepEqual(calls, []);
  await expectResponse(
    await settings.PUT(request("/me/settings", "PUT", { json })),
    409,
    conflict,
  );
  await expectResponse(
    await assets.GET(
      request("/me/assets/" + assetId, "GET", { omitAccountHeaders: true }),
      { params: Promise.resolve({ segment: assetId }) },
    ),
    404,
    notFound,
  );
});
