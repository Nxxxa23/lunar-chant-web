import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import Module, { createRequire } from "node:module";
import { test, type TestContext } from "node:test";

import type {
  AccountSummary,
  AuthAttempt,
  PlatformAuthInput,
  PlatformAuthResult,
  PlatformAuthState,
  SessionView,
} from "@/shared/contracts";
// Next resolves this marker on the server. The Node runner only loads server modules in this test.
const testRequire = createRequire(__filename);
const markerPath = testRequire.resolve("server-only");
testRequire.cache[markerPath] ??= Object.assign(new Module(markerPath), {
  loaded: true,
});

const { createAuthHandlers }: typeof import("@/server/account/auth-handlers") =
  testRequire("../../src/server/account/auth-handlers");
const {
  getPlatformCredential,
  withPlatformCredential,
  internalFetch,
  internalRequest,
  requireSiteSession,
}: typeof import("@/server/account/client") = testRequire(
  "../../src/server/account/client",
);
const {
  getSession,
  logout,
  unlinkAccount,
}: typeof import("@/server/account/session") = testRequire(
  "../../src/server/account/session",
);

const { authenticate }: typeof import("@/server/account/site-auth") =
  testRequire("../../src/server/account/site-auth");
const { GET: searchMusic }: typeof import("@/app/api/v1/music/search/route") =
  testRequire("../../src/app/api/v1/music/search/route");
const { verifyAuth }: typeof import("@/server/platform/auth") = testRequire(
  "../../src/server/platform/auth",
);
const netease = testRequire("@neteasecloudmusicapienhanced/api");

const ORIGIN = "https://lunar.test";
const API = `${ORIGIN}/api/v1`;
const BACKEND = "http://127.0.0.1:18080";
const INTERNAL_TOKEN = "a03-fixture-internal-token";
const PLATFORM_CREDENTIAL = "fixture=platform-secret";
const REQUEST_ID = "a03-request";
const ATTEMPT = "/auth/attempts";
const visitor: SessionView = {
  user: null,
  bindingRevision: 0,
  accounts: [],
  revision: 0,
};
const user = { storageKey: randomUUID(), id: "1", username: "moonlistener" };
const signedIn: SessionView = { ...visitor, user, revision: 1 };
const account: AccountSummary = {
  id: "11",
  provider: "netease",
  providerUserId: "123",
  nickname: "测试账号",
  avatarUrl: null,
  vip: false,
  authorizationStatus: "AUTHORIZED",
  credentialVersion: "1",
};
const otherAccount: AccountSummary = {
  ...account,
  id: "22",
  provider: "kugou",
  providerUserId: "456",
};

process.env.APP_PUBLIC_ORIGIN = ORIGIN;
process.env.APP_INTERNAL_BASE_URL = BACKEND;
process.env.APP_INTERNAL_TOKEN = INTERNAL_TOKEN;

function request(
  path: string,
  method = "GET",
  options: {
    cookies?: string;
    json?: unknown;
    revision?: string;
    bindingRevision?: string;
    accountId?: string;
    origin?: string;
  } = {},
): Request {
  const headers = new Headers({ "X-Request-Id": REQUEST_ID });
  if (method !== "GET") headers.set("Origin", options.origin ?? ORIGIN);
  if (options.cookies) headers.set("Cookie", options.cookies);
  if (path === ATTEMPT || path.startsWith("/session/accounts/")) {
    headers.set("X-Binding-Revision", options.bindingRevision ?? "0");
    headers.set("X-Account-Id", user.id);
    headers.set("X-Session-Revision", "1");
  }
  if (options.revision !== undefined)
    headers.set("X-Session-Revision", options.revision);
  if (options.accountId !== undefined)
    headers.set("X-Account-Id", options.accountId);
  if (options.json !== undefined)
    headers.set("Content-Type", "application/json");
  return new Request(`${API}${path}`, {
    method,
    headers,
    body: JSON.stringify(options.json),
  });
}

function cookie(response: Response, name: string): string {
  const header = response.headers
    .getSetCookie()
    .find((value) => value.startsWith(`${name}=`));
  assert.ok(header, `expected ${name}`);
  assert.match(header, /HttpOnly/);
  assert.match(header, /SameSite=Lax/);
  assert.match(header, /Secure/);
  return header.split(";", 1)[0];
}

async function openBrowser(): Promise<string> {
  const response = await getSession(request("/session"));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), visitor);
  return cookie(response, "lunarchant_prelogin");
}

function error(code: string, status: number): Response {
  return Response.json(
    { code, message: code, requestId: REQUEST_ID },
    { status },
  );
}

async function expectError(response: Response, status: number, code: string) {
  assert.equal(response.status, status);
  assert.equal(response.headers.get("Cache-Control"), "private, no-store");
  const body = await response.json();
  assert.deepEqual(Object.keys(body).sort(), ["code", "message", "requestId"]);
  assert.equal(body.code, code);
  assert.equal(body.requestId, REQUEST_ID);
}

type Call = { path: string; method: string; headers: Headers; body: unknown };

function fakeBackend(
  t: TestContext,
  beforeConfirm?: (call: Call) => Promise<void>,
  externalFetch?: typeof fetch,
  credential = PLATFORM_CREDENTIAL,
) {
  const calls: Call[] = [];
  const sessions = new Map<string, SessionView>();
  const receipts = new Map<string, { token: string; session: SessionView }>();
  t.mock.method(globalThis, "fetch", async (input: URL, init: RequestInit) => {
    const url = new URL(input);
    if (url.origin !== BACKEND && externalFetch)
      return externalFetch(url, init);
    assert.equal(url.origin, BACKEND);
    const path = url.pathname;
    assert.ok(path.startsWith("/internal/v1/"));
    const headers = new Headers(init.headers);
    assert.equal(headers.get("Authorization"), `Bearer ${INTERNAL_TOKEN}`);
    assert.equal(headers.get("X-Request-Id"), REQUEST_ID);
    assert.equal(headers.get("Cookie"), null);
    assert.equal(init.redirect, "error");
    assert.equal(init.cache, "no-store");
    const token = headers.get("X-Session-Token") ?? "";
    const method = init.method ?? "GET";
    const body =
      typeof init.body === "string" ? JSON.parse(init.body) : undefined;
    calls.push({ method, path, headers, body });
    const current = sessions.get(token) ?? visitor;
    const revision = headers.get("X-Session-Revision");
    const accountId = headers.get("X-Account-Id");
    const matches =
      revision === String(current.revision) &&
      accountId === (current.user?.id ?? null);
    if (
      path === "/internal/v1/auth/register" ||
      path === "/internal/v1/auth/login"
    ) {
      if (current.user) return error("ALREADY_SIGNED_IN", 409);
      const newToken = headers.get("X-New-Session-Token")!;
      assert.match(newToken, /^[A-Za-z0-9_-]{43}$/);
      if (body.password === "wrong password")
        return error("INVALID_CREDENTIALS", 401);
      if (body.username === "taken_user") return error("USERNAME_TAKEN", 409);
      sessions.set(newToken, signedIn);
      return Response.json(signedIn, {
        status: path.endsWith("register") ? 201 : 200,
      });
    }
    if (path === "/internal/v1/session/confirm") {
      await beforeConfirm?.(calls.at(-1)!);
      if (!current.user || !sessions.has(token))
        return error("SESSION_EXPIRED", 401);
      const previous = receipts.get(body.attemptId);
      if (previous)
        return previous.token === token
          ? Response.json(previous.session)
          : error("ACCOUNT_ACCESS_DENIED", 403);
      if (!matches || current.bindingRevision !== body.expectedBindingRevision)
        return error("ACCOUNT_CHANGED", 409);
      const selected = body.provider === "kugou" ? otherAccount : account;
      if (body.targetAccountId && body.targetAccountId !== selected.id)
        return error("PLATFORM_ACCOUNT_MISMATCH", 409);
      const session = {
        ...current,
        accounts: [
          ...current.accounts.filter(({ id }) => id !== selected.id),
          selected,
        ],
        bindingRevision: current.bindingRevision + 1,
      };
      sessions.set(token, session);
      receipts.set(body.attemptId, { token, session });
      return Response.json(session);
    }
    if (path === "/internal/v1/session" && method === "GET") {
      return Response.json({ ...current, credential: "private-session-extra" });
    }
    if (path === "/internal/v1/session" && method === "DELETE") {
      sessions.delete(token);
      return new Response(null, { status: 204 });
    }
    if (!current.user) return error("SESSION_EXPIRED", 401);
    if (!matches) return error("ACCOUNT_CHANGED", 409);
    if (path === "/internal/v1/session/credential") {
      const binding = current.accounts.find(
        (a) => a.provider === url.searchParams.get("provider"),
      );
      if (!binding) return error("PLATFORM_ACCOUNT_REQUIRED", 409);
      assert.equal(headers.get("X-Platform-Account-Id"), binding.id);
      assert.equal(
        headers.get("X-Credential-Version"),
        binding.credentialVersion,
      );
      return Response.json({
        accountId: binding.id,
        provider: binding.provider,
        credential,
        credentialVersion: binding.credentialVersion,
      });
    }
    if (path === "/internal/v1/session/credential/expire") {
      assert.deepEqual(body, { accountId: account.id, credentialVersion: "1" });
      return new Response(null, { status: 204 });
    }
    assert.equal(method, "DELETE");
    assert.equal(
      headers.get("X-Binding-Revision"),
      String(current.bindingRevision),
    );
    const targetId = path.split("/").at(-1);
    const target = current.accounts.find(({ id }) => id === targetId);
    if (!target) return error("ACCOUNT_ACCESS_DENIED", 403);
    const session = {
      ...current,
      bindingRevision: current.bindingRevision + 1,
      accounts: current.accounts.filter(({ id }) => id !== targetId),
    };
    sessions.set(token, session);
    return Response.json(session);
  });
  return { calls, sessions };
}

type Adapter = Parameters<typeof createAuthHandlers>[0];

function confirmed(state: PlatformAuthState): PlatformAuthResult {
  return {
    attempt: { ...state.attempt, status: "confirmed", session: visitor },
    context: { flow: state.context.flow },
    confirmed: {
      providerUserId: state.provider === "kugou" ? "456" : "123",
      nickname: "测试账号",
      avatarUrl: null,
      vip: false,
      credential: PLATFORM_CREDENTIAL,
    },
  };
}

function fixture(overrides: Partial<Adapter> = {}): Adapter {
  return {
    async startAuth({ flow, phone }) {
      return {
        attempt: {
          id: randomUUID(),
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
          status: flow === "qr" ? "pending" : "sms_sent",
          ...(flow === "qr"
            ? { qrUrl: "data:image/png;base64,cXI=", pollAfterMs: 1800 }
            : {}),
        },
        context: { flow, phone, qrKey: "private-qr-key" },
      };
    },
    async pollAuth(state) {
      return confirmed(state);
    },
    async submitChallenge(state) {
      return { ...state, attempt: { ...state.attempt, status: "sms_sent" } };
    },
    async verifyAuth(state) {
      return confirmed(state);
    },
    ...overrides,
  };
}

function startRequest(cookies: string, sms = false, phone = "13800138000") {
  return request(ATTEMPT, "POST", {
    cookies,
    json: sms
      ? { provider: "kugou", flow: "sms", phone }
      : { provider: "netease", flow: "qr" },
  });
}

function deferred() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

test("registration issues a session only after Java accepts and errors leave the cookie alone", async (t) => {
  fakeBackend(t);
  const cookies = await openBrowser();
  const run = (username: string, password = "fixture password") =>
    authenticate(
      request("/auth/register", "POST", {
        cookies,
        json: { username, password },
      }),
      "register",
    );
  const failed = await run("taken_user");
  await expectError(failed, 409, "USERNAME_TAKEN");
  assert.deepEqual(failed.headers.getSetCookie(), []);
  const signedUp = await run("moonlistener");
  assert.equal(signedUp.status, 201);
  const site = cookie(signedUp, "lunarchant_session");
  const publicSession = { ...signedIn, qqAuthorizationAvailable: true };
  assert.deepEqual(await signedUp.json(), publicSession);
  const current = await getSession(
    request("/session", "GET", { cookies: site }),
  );
  assert.deepEqual(await current.json(), publicSession);
  await expectError(
    await authenticate(
      request("/auth/login", "POST", {
        cookies: site,
        json: { username: "moonlistener", password: "fixture password" },
      }),
      "login",
    ),
    409,
    "ALREADY_SIGNED_IN",
  );
  await expectError(
    await authenticate(
      request("/auth/login", "POST", {
        cookies,
        json: { username: "moonlistener", password: "wrong password" },
      }),
      "login",
    ),
    401,
    "INVALID_CREDENTIALS",
  );
});

test("only a successful opted-in login issues a persistent session cookie", async (t) => {
  const { calls } = fakeBackend(t);
  const login = (rememberMe: unknown, password = "fixture password") =>
    authenticate(
      request("/auth/login", "POST", {
        json: { username: "moonlistener", password, rememberMe },
      }),
      "login",
    );

  const invalid = await login("true");
  await expectError(invalid, 400, "INVALID_REQUEST");
  assert.deepEqual(invalid.headers.getSetCookie(), []);
  assert.equal(calls.length, 0);

  const failed = await login(true, "wrong password");
  await expectError(failed, 401, "INVALID_CREDENTIALS");
  assert.deepEqual(failed.headers.getSetCookie(), []);

  for (const rememberMe of [undefined, false, true]) {
    const response = await login(rememberMe);
    assert.equal(response.status, 200);
    const site = cookie(response, "lunarchant_session");
    const header = response.headers
      .getSetCookie()
      .find((value) => value.startsWith(site));
    const attributes = rememberMe
      ? "; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=2592000"
      : "; Path=/; HttpOnly; SameSite=Lax; Secure";
    assert.equal(header, site + attributes);
    assert.deepEqual(calls.at(-1)?.body, {
      username: "moonlistener",
      password: "fixture password",
    });
  }
});

async function signedBrowser(
  sessions: Map<string, SessionView>,
  token: string,
  session = signedIn,
) {
  const binding = await openBrowser();
  sessions.set(token, session);
  return `${binding}; lunarchant_session=${token}`;
}

test("Netease SMS distinguishes captcha and login rejections and allows a retry", async (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const verify = t.mock.method(netease, "captcha_verify", async () => {
    throw { status: 503, body: { code: 503, msg: "验证码错误" } };
  });
  const login = t.mock.method(netease, "login_cellphone", async () => {
    assert.fail("login must wait for successful captcha verification");
  });
  const { sessions } = fakeBackend(t);
  const cookies = await signedBrowser(sessions, "netease-sms-fixture");
  const api = createAuthHandlers(fixture({ verifyAuth }));
  const start = await api.start(
    request(ATTEMPT, "POST", {
      cookies,
      json: { provider: "netease", flow: "sms", phone: "13800138000" },
    }),
  );
  assert.equal(start.status, 201);
  const attempt: AuthAttempt = await start.json();
  const submit = () =>
    api.action(
      request(`${ATTEMPT}/${attempt.id}/verify`, "POST", {
        cookies,
        json: { code: "123456" },
      }),
      attempt.id,
      "verify",
    );
  const response = await submit();
  assert.equal(response.status, 400);
  const platform = {
    operation: "netease-sms-captcha-verify",
    sdkStatus: 503,
    upstreamCode: 503,
    upstreamMessage: "验证码错误",
  };
  assert.deepEqual(await response.json(), {
    code: "INVALID_CODE",
    message: "网易云验证码错误或已过期，请重新获取验证码。",
    requestId: REQUEST_ID,
    platform,
  });
  const log = String(warn.mock.calls[0].arguments[0]);
  assert.deepEqual(JSON.parse(log.slice("[music-platform] ".length)), {
    requestId: REQUEST_ID,
    operation: "netease-sms-verify",
    status: 400,
    code: "INVALID_CODE",
    platform,
  });
  assert.equal(login.mock.callCount(), 0);

  verify.mock.mockImplementation(async () => ({
    body: { code: 200, data: true },
  }));
  login.mock.mockImplementation(async () => {
    throw {
      status: 400,
      body: {
        code: 10004,
        message: "当前登录存在安全风险，请稍后再试",
        redirectUrl: "https://music.163.com/?ticket=private-fixture",
      },
    };
  });
  const restricted = await submit();
  assert.equal(restricted.status, 403);
  assert.deepEqual(await restricted.json(), {
    code: "PLATFORM_LOGIN_RESTRICTED",
    message:
      "网易云因安全原因拒绝了短信登录。请在网易云音乐客户端确认登录后，使用扫码授权。",
    requestId: REQUEST_ID,
    platform: {
      operation: "netease-sms-login",
      sdkStatus: 400,
      upstreamCode: 10004,
    },
  });
  assert.doesNotMatch(
    String(warn.mock.calls[1].arguments[0]),
    /private-fixture/,
  );

  login.mock.mockImplementation(async () => ({
    body: { code: 200, profile: { userId: 123 } },
    cookie: [PLATFORM_CREDENTIAL],
  }));
  t.mock.method(netease, "vip_info_v2", async () => ({ body: { code: 200 } }));
  const retried = await submit();
  assert.equal(retried.status, 200);
  const confirmed: AuthAttempt = await retried.json();
  assert.equal(confirmed.status, "confirmed");
  assert.deepEqual(confirmed.session?.accounts, [account]);
  assert.equal(login.mock.callCount(), 2);
});

test("visitors cannot start QR and a signed-in QR never replaces the site cookie", async (t) => {
  const { calls, sessions } = fakeBackend(t);
  let starts = 0;
  const adapter = fixture();
  const api = createAuthHandlers(
    fixture({
      async startAuth(input) {
        starts++;
        return adapter.startAuth(input);
      },
    }),
  );
  const visitorCookie = await openBrowser();
  await expectError(
    await api.start(startRequest(visitorCookie)),
    401,
    "SESSION_EXPIRED",
  );
  assert.equal(starts, 0);
  const cookies = await signedBrowser(sessions, "qr-fixture");
  const start = await api.start(startRequest(cookies));
  assert.equal(start.status, 201);
  const pending: AuthAttempt = await start.json();
  assert.equal(pending.status, "pending");
  assert.ok(!JSON.stringify(pending).includes("private-qr-key"));
  const path = `${ATTEMPT}/${pending.id}/poll`;
  const poll = () =>
    api.action(request(path, "POST", { cookies }), pending.id, "poll");
  await expectError(
    await api.action(
      request(path, "POST", { cookies: visitorCookie }),
      pending.id,
      "poll",
    ),
    404,
    "RESOURCE_NOT_FOUND",
  );
  const confirmed = await poll();
  assert.equal(confirmed.status, 200);
  assert.deepEqual(confirmed.headers.getSetCookie(), []);
  const result = await confirmed.json();
  assert.deepEqual(result.session.accounts, [account]);
  assert.equal(result.session.revision, signedIn.revision);
  assert.ok(!JSON.stringify(result).includes(PLATFORM_CREDENTIAL));
  assert.deepEqual(await (await poll()).json(), result);
  const callsToConfirm = calls.filter(({ path }) => path.endsWith("/confirm"));
  assert.equal(callsToConfirm.length, 1);
  assert.equal(callsToConfirm[0].headers.get("X-Session-Token"), "qr-fixture");
  assert.equal(callsToConfirm[0].headers.get("X-Session-Revision"), "1");
  assert.equal(
    (callsToConfirm[0].body as { expectedBindingRevision: number })
      .expectedBindingRevision,
    0,
  );
  sessions.set("qr-fixture", { ...result.session, bindingRevision: 2 });
  await expectError(await poll(), 409, "ACCOUNT_CHANGED");
});

test("Kugou SMS preserves private challenge context and passes a target binding to Java", async (t) => {
  const { calls, sessions } = fakeBackend(t);
  const cookies = await signedBrowser(sessions, "sms-fixture", {
    ...signedIn,
    accounts: [otherAccount],
  });
  const adapter = fixture();
  const api = createAuthHandlers(
    fixture({
      async startAuth(input) {
        const result = await adapter.startAuth(input);
        return {
          ...result,
          context: { ...result.context, phone: input.phone },
          attempt: {
            ...result.attempt,
            status: "challenge_required",
            challenge: {
              vType: 23,
              txAppId: "test-app",
              eventId: "private-event",
            },
          } as typeof result.attempt,
        };
      },
      async verifyAuth(state) {
        assert.equal(state.context.phone, "13800138002");
        return confirmed(state);
      },
    }),
  );
  const start = await api.start(
    request(ATTEMPT, "POST", {
      cookies,
      json: {
        provider: "kugou",
        flow: "sms",
        phone: "13800138002",
        targetAccountId: otherAccount.id,
      },
    }),
  );
  assert.equal(start.status, 201);
  const attempt: AuthAttempt = await start.json();
  assert.deepEqual(attempt.challenge, { vType: 23, txAppId: "test-app" });
  const challenge = await api.action(
    request(`${ATTEMPT}/${attempt.id}/challenge`, "POST", {
      cookies,
      json: { result: { ticket: "test-ticket", randstr: "test-rand" } },
    }),
    attempt.id,
    "challenge",
  );
  assert.equal((await challenge.json()).status, "sms_sent");
  const verify = await api.action(
    request(`${ATTEMPT}/${attempt.id}/verify`, "POST", {
      cookies,
      json: { code: "123456" },
    }),
    attempt.id,
    "verify",
  );
  assert.equal(verify.status, 200);
  assert.deepEqual(verify.headers.getSetCookie(), []);
  const confirm = calls.find(({ path }) => path.endsWith("/confirm"));
  assert.equal(
    (confirm?.body as { targetAccountId: string }).targetAccountId,
    otherAccount.id,
  );
});

test("cancelling during a platform poll prevents its response from committing", async (t) => {
  const { sessions, calls } = fakeBackend(t);
  const cookies = await signedBrowser(sessions, "cancel-fixture");
  const started = deferred();
  const running = deferred();
  const api = createAuthHandlers(
    fixture({
      async pollAuth(state) {
        started.release();
        await running.promise;
        return confirmed(state);
      },
    }),
  );
  const attempt: AuthAttempt = await (
    await api.start(startRequest(cookies))
  ).json();
  const poll = api.action(
    request(`${ATTEMPT}/${attempt.id}/poll`, "POST", { cookies }),
    attempt.id,
    "poll",
  );
  await started.promise;
  assert.equal(
    (
      await api.cancel(
        request(`${ATTEMPT}/${attempt.id}`, "DELETE", { cookies }),
        attempt.id,
      )
    ).status,
    204,
  );
  running.release();
  await expectError(await poll, 409, "INVALID_AUTH_STATE");
  assert.ok(!calls.some(({ path }) => path.endsWith("/confirm")));
});

test("logout invalidates an in-flight authorization", async (t) => {
  const { sessions, calls } = fakeBackend(t);
  const cookies = await signedBrowser(sessions, "logout-fixture");
  const entered = deferred();
  const release = deferred();
  const api = createAuthHandlers(
    fixture({
      async pollAuth(state) {
        entered.release();
        await release.promise;
        return confirmed(state);
      },
    }),
  );
  const attempt: AuthAttempt = await (
    await api.start(startRequest(cookies))
  ).json();
  const poll = api.action(
    request(`${ATTEMPT}/${attempt.id}/poll`, "POST", { cookies }),
    attempt.id,
    "poll",
  );
  await entered.promise;
  assert.equal(
    (
      await logout(
        request("/session", "DELETE", {
          cookies,
          accountId: user.id,
          revision: "1",
        }),
      )
    ).status,
    204,
  );
  release.release();
  await expectError(await poll, 409, "INVALID_AUTH_STATE");
  assert.ok(!calls.some(({ path }) => path.endsWith("/confirm")));
});

test("only a platform credential rejection reports the captured credential version", async (t) => {
  const { sessions, calls } = fakeBackend(t);
  const cookies = await signedBrowser(sessions, "expire-fixture", {
    ...signedIn,
    accounts: [account],
  });
  const context = await requireSiteSession(
    request("/session", "GET", {
      cookies,
      revision: "1",
      accountId: user.id,
    }),
  );
  const failed = (code: string) =>
    withPlatformCredential(context, "netease", async () => {
      throw Object.assign(new Error(code), { code });
    });
  await assert.rejects(failed("SOURCE_EXPIRED"), { code: "SOURCE_EXPIRED" });
  assert.ok(!calls.some(({ path }) => path.endsWith("/expire")));
  await assert.rejects(failed("PLATFORM_REAUTH_REQUIRED"), {
    code: "PLATFORM_REAUTH_REQUIRED",
  });
  assert.equal(calls.filter(({ path }) => path.endsWith("/expire")).length, 1);
});

test("unlink rejects foreign origins and stale revisions, and keeps the other platform authorized", async (t) => {
  const { calls, sessions } = fakeBackend(t);
  const binding = await openBrowser();
  sessions.set("fixture-token", {
    ...signedIn,
    accounts: [account, otherAccount],
    revision: 1,
  });
  const cookies = `${binding}; lunarchant_session=fixture-token`;
  const path = `/session/accounts/${account.id}`;
  await expectError(
    await unlinkAccount(
      request(path, "DELETE", {
        cookies,
        accountId: user.id,
        revision: "1",
        origin: "https://another.test",
      }),
      account.id,
    ),
    403,
    "ACCOUNT_ACCESS_DENIED",
  );
  assert.equal(calls.length, 0);
  const unlink = (
    revision: string,
    bindingRevision: string,
    accountId = user.id,
  ) =>
    unlinkAccount(
      request(path, "DELETE", {
        cookies,
        accountId,
        revision,
        bindingRevision,
      }),
      account.id,
    );
  await expectError(await unlink("1", "3"), 409, "ACCOUNT_CHANGED");
  await expectError(await unlink("2", "0"), 409, "ACCOUNT_CHANGED");
  await expectError(await unlink("1", "0", account.id), 409, "ACCOUNT_CHANGED");
  const removed = await unlink("1", "0");
  assert.deepEqual(await removed.json(), {
    ...signedIn,
    qqAuthorizationAvailable: true,
    bindingRevision: 1,
    accounts: [otherAccount],
  });
  const context = await requireSiteSession(
    request("/session", "GET", { cookies, accountId: user.id, revision: "1" }),
  );
  await assert.rejects(getPlatformCredential(context, "netease"), {
    code: "PLATFORM_ACCOUNT_REQUIRED",
  });
  assert.equal(
    (await getPlatformCredential(context, "kugou")).accountId,
    otherAccount.id,
  );
  await expectError(
    await logout(
      request("/session", "DELETE", { cookies, accountId: "7", revision: "1" }),
    ),
    409,
    "ACCOUNT_CHANGED",
  );
  const ended = await logout(
    request("/session", "DELETE", {
      cookies,
      accountId: user.id,
      revision: "1",
    }),
  );
  assert.equal(ended.status, 204);
  assert.match(
    ended.headers.getSetCookie()[0],
    /lunarchant_session=;.*Max-Age=0/,
  );
  assert.deepEqual(
    await (await getSession(request("/session", "GET", { cookies }))).json(),
    visitor,
  );
  const repeated = await logout(request("/session", "DELETE", { cookies }));
  assert.equal(repeated.status, 204);
  assert.match(repeated.headers.getSetCookie()[0], /Max-Age=0/);
});

test("internal helpers enforce scope and expose raw responses only on the server", async (t) => {
  const { calls, sessions } = fakeBackend(t);
  sessions.set("fixture-token", {
    ...signedIn,
    accounts: [account],
    revision: 1,
  });
  const options = { cookies: "lunarchant_session=fixture-token" };
  await assert.rejects(
    requireSiteSession(request("/session", "GET", options)),
    { code: "INVALID_REQUEST" },
  );
  const auth = await requireSiteSession(request("/session", "GET", options), {
    allowMissingAccountHeaders: true,
  });
  assert.equal(
    (await getPlatformCredential(auth, "netease")).credential,
    PLATFORM_CREDENTIAL,
  );
  const raw = await internalFetch("/session", {
    requestId: REQUEST_ID,
    headers: { Cookie: "must-not-forward" },
  });
  assert.equal(raw.status, 200);
  const count = calls.length;
  await assert.rejects(internalRequest("/../outside"), {
    code: "SERVICE_UNAVAILABLE",
  });
  assert.equal(calls.length, count);
});

test("configured HTTP sites keep same-origin checks and issue HTTP cookies", async (t) => {
  const site = "http://192.0.2.10:3000";
  process.env.APP_PUBLIC_ORIGIN = site;
  t.after(() => {
    process.env.APP_PUBLIC_ORIGIN = ORIGIN;
  });
  fakeBackend(t);
  const response = await getSession(request("/session"));
  assert.equal(response.status, 200);
  const header = response.headers.get("Set-Cookie") ?? "";
  assert.match(header, /lunarchant_prelogin=.*HttpOnly; SameSite=Lax/);
  assert.doesNotMatch(header, /Secure/);
  const api = createAuthHandlers(fixture());
  await expectError(
    await api.start(request(ATTEMPT, "POST", { origin: site, json: {} })),
    400,
    "AUTH_FLOW_UNSUPPORTED",
  );
  await expectError(
    await api.start(request(ATTEMPT, "POST", { origin: "http://192.0.2.10" })),
    403,
    "ACCOUNT_ACCESS_DENIED",
  );
});

test("loopback requests use the browser Host when Next normalizes the request URL", async (t) => {
  delete process.env.APP_PUBLIC_ORIGIN;
  t.after(() => {
    process.env.APP_PUBLIC_ORIGIN = ORIGIN;
  });
  const api = createAuthHandlers(fixture());
  const normalized = "http://localhost:31903/api/v1/auth/attempts";
  const local = new Request(normalized, {
    method: "POST",
    body: "{}",
    headers: {
      Host: "127.0.0.1:31903",
      Origin: "http://127.0.0.1:31903",
      "X-Request-Id": REQUEST_ID,
    },
  });
  await expectError(await api.start(local), 400, "AUTH_FLOW_UNSUPPORTED");
  const foreign = new Request(normalized, {
    method: "POST",
    body: "{}",
    headers: {
      Host: "foreign.test:31903",
      Origin: "http://foreign.test:31903",
      "X-Request-Id": REQUEST_ID,
    },
  });
  await expectError(await api.start(foreign), 503, "SERVICE_UNAVAILABLE");
});

test("a second bind is rejected and a different identity cannot renew an existing authorization", async (t) => {
  const { sessions, calls } = fakeBackend(t);
  const cookies = await signedBrowser(sessions, "renew-test", {
    ...signedIn,
    accounts: [
      {
        ...account,
        providerUserId: "555",
        authorizationStatus: "REAUTH_REQUIRED",
      },
      otherAccount,
    ],
  });
  const api = createAuthHandlers(fixture());
  await expectError(
    await api.start(startRequest(cookies)),
    409,
    "PLATFORM_ACCOUNT_LIMIT",
  );
  const attempt = await (
    await api.start(
      request(ATTEMPT, "POST", {
        cookies,
        json: { provider: "netease", flow: "qr", targetAccountId: account.id },
      }),
    )
  ).json();
  await expectError(
    await api.action(
      request(ATTEMPT + "/" + attempt.id + "/poll", "POST", { cookies }),
      attempt.id,
      "poll",
    ),
    409,
    "PLATFORM_ACCOUNT_MISMATCH",
  );
  assert.ok(!calls.some(({ path }) => path.endsWith("/confirm")));
});
test("a response is discarded if its own binding changes during the request", async (t) => {
  const { sessions } = fakeBackend(t);
  const cookies = await signedBrowser(sessions, "late-test", {
    ...signedIn,
    accounts: [account, otherAccount],
  });
  const auth = await requireSiteSession(
    request("/session", "GET", { cookies, accountId: user.id, revision: "1" }),
  );
  assert.equal(
    await withPlatformCredential(auth, "netease", async () => {
      sessions.set("late-test", {
        ...signedIn,
        bindingRevision: 1,
        accounts: [account],
      });
      return "ok";
    }),
    "ok",
  );
  await assert.rejects(
    withPlatformCredential(auth, "netease", async () => {
      sessions.set("late-test", {
        ...signedIn,
        bindingRevision: 2,
        accounts: [{ ...account, credentialVersion: "2" }],
      });
      return "stale";
    }),
    { code: "ACCOUNT_CHANGED" },
  );
});

test("QQ public search needs only a signed-in site account", async (t) => {
  const queries: string[] = [];
  const { sessions, calls } = fakeBackend(t, undefined, async (input, init) => {
    const url = new URL(String(input));
    assert.equal(url.href, "https://u.y.qq.com/cgi-bin/musicu.fcg");
    const { comm, req_0 } = JSON.parse(String(init?.body));
    assert.equal(comm.uin, 0);
    assert.doesNotMatch(
      new Headers(init?.headers).get("Cookie") ?? "",
      /uin=|qm_keyst=|lunarchant/,
    );
    queries.push(req_0.param.query);
    return Response.json({
      code: 0,
      req_0: { code: 0, data: { body: { item_song: [] }, meta: { sum: 0 } } },
    });
  });
  const token = "public-qq-search";
  const cookies = await signedBrowser(sessions, token, signedIn);
  const searchPath = "/music/search?provider=qq&q=";
  const options = { cookies, accountId: user.id, revision: "1" };
  calls.length = 0;

  const unbound = await searchMusic(
    request(searchPath + "晴天", "GET", options),
  );
  assert.equal(unbound.status, 200);
  assert.deepEqual(await unbound.json(), { items: [], nextCursor: null });

  sessions.set(token, {
    ...signedIn,
    bindingRevision: 1,
    accounts: [
      { ...account, provider: "qq", authorizationStatus: "REAUTH_REQUIRED" },
    ],
  });
  const expired = await searchMusic(
    request(searchPath + "夜曲", "GET", options),
  );
  assert.equal(expired.status, 200);
  assert.deepEqual(await expired.json(), { items: [], nextCursor: null });

  await expectError(
    await searchMusic(request(searchPath + "晴天")),
    401,
    "SESSION_EXPIRED",
  );
  assert.deepEqual(queries, ["晴天", "夜曲"]);
  assert.deepEqual(
    calls.map(({ path }) => path),
    ["/internal/v1/session", "/internal/v1/session"],
  );
});

test("QQ search uses an authorized binding and keeps public search available if QQ rejects it", async (t) => {
  const uins: number[] = [];
  const { sessions, calls } = fakeBackend(
    t,
    undefined,
    async (_, init) => {
      const { comm } = JSON.parse(String(init?.body));
      uins.push(comm.uin);
      if (comm.uin) return Response.json({ code: 0, req_0: { code: 1000 } });
      const body = { item_song: [{ id: 97773, mid: "SongA", name: "晴天" }] };
      return Response.json({
        code: 0,
        req_0: { code: 0, data: { body, meta: { sum: 1 } } },
      });
    },
    "qq-sdk:v1:uin=123; guid=fixture",
  );
  const cookies = await signedBrowser(sessions, "bound-qq-search", {
    ...signedIn,
    accounts: [{ ...account, provider: "qq" }],
  });
  const result = await searchMusic(
    request("/music/search?provider=qq&q=晴天", "GET", {
      cookies,
      accountId: user.id,
      revision: "1",
    }),
  );
  assert.equal(result.status, 200);
  assert.equal((await result.json()).items[0].providerTrackKey, "SongA");
  assert.deepEqual(uins, [123, 0]);
  assert.ok(!calls.some((call) => call.path.endsWith("/expire")));
});

test("QQ binding starts only with an explicit QR channel", async (t) => {
  const { sessions, calls } = fakeBackend(t);
  const cookies = await signedBrowser(sessions, "qq-channels");
  const starts: PlatformAuthInput[] = [];
  const cancellations: string[] = [];
  const polling = deferred();
  const reply = deferred();
  let oldPoll: Promise<Response> | undefined;
  const platform = fixture();
  const api = createAuthHandlers({
    ...platform,
    async startAuth(input: PlatformAuthInput) {
      starts.push(input);
      const result = await platform.startAuth(input);
      return {
        ...result,
        context: {
          ...result.context,
          channel: input.channel,
          qqAttemptId: "private-gateway-attempt-" + input.channel,
        },
      };
    },
    async pollAuth(state) {
      polling.release();
      await reply.promise;
      return confirmed(state);
    },
    async cancelAuth(state) {
      cancellations.push(state.context.qqAttemptId ?? "");
    },
  });

  for (const json of [
    { provider: "qq", flow: "sms", channel: "qq" },
    { provider: "qq", flow: "qr" },
    { provider: "qq", flow: "qr", channel: "unknown" },
    { provider: "netease", flow: "qr", channel: "wechat" },
  ]) {
    const response = await api.start(
      request(ATTEMPT, "POST", { cookies, json }),
    );
    assert.equal(response.status, 400);
  }
  assert.deepEqual(starts, []);

  for (const channel of ["qq", "wechat"] as const) {
    const json = { provider: "qq", flow: "qr", channel };
    const response = await api.start(
      request(ATTEMPT, "POST", { cookies, json }),
    );
    assert.equal(response.status, 201);
    const body = await response.json();
    assert.equal(body.status, "pending");
    assert.equal(body.qqAttemptId, undefined);
    assert.equal(body.qrKey, undefined);
    if (channel === "qq") {
      oldPoll = api.action(
        request(ATTEMPT + "/" + body.id + "/poll", "POST", { cookies }),
        body.id,
        "poll",
      );
      await polling.promise;
    }
  }
  reply.release();
  assert.ok(oldPoll);
  await expectError(await oldPoll, 409, "INVALID_AUTH_STATE");
  assert.deepEqual(cancellations, ["private-gateway-attempt-qq"]);
  assert.ok(!calls.some(({ path }) => path.endsWith("/confirm")));
  assert.deepEqual(starts, [
    { provider: "qq", flow: "qr", channel: "qq" },
    { provider: "qq", flow: "qr", channel: "wechat" },
  ]);
});
