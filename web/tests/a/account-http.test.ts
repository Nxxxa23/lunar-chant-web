import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import Module, { createRequire } from "node:module";
import { test, type TestContext } from "node:test";
import { setImmediate } from "node:timers/promises";
import type {
  AccountSummary,
  AuthAttempt,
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
  getActiveCredential,
  internalFetch,
  internalRequest,
  requireActiveAccount,
}: typeof import("@/server/account/client") = testRequire(
  "../../src/server/account/client",
);
const {
  getSession,
  logout,
  switchAccount,
  unlinkAccount,
}: typeof import("@/server/account/session") = testRequire(
  "../../src/server/account/session",
);

const ORIGIN = "https://lunar.test";
const API = `${ORIGIN}/api/v1`;
const BACKEND = "http://127.0.0.1:18080";
const INTERNAL_TOKEN = "a03-fixture-internal-token";
const PLATFORM_CREDENTIAL = "fixture=platform-secret";
const REQUEST_ID = "a03-request";
const ATTEMPT = "/auth/attempts";
const visitor: SessionView = { activeAccount: null, accounts: [], revision: 0 };
const account: AccountSummary = {
  id: "11",
  provider: "netease",
  providerUserId: "123",
  nickname: "测试账号",
  avatarUrl: null,
  vip: false,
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
    accountId?: string;
    origin?: string;
  } = {},
): Request {
  const headers = new Headers({ "X-Request-Id": REQUEST_ID });
  if (method !== "GET") headers.set("Origin", options.origin ?? ORIGIN);
  if (options.cookies) headers.set("Cookie", options.cookies);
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
) {
  const calls: Call[] = [];
  const sessions = new Map<string, SessionView>();
  const receipts = new Map<string, { token: string; session: SessionView }>();
  t.mock.method(globalThis, "fetch", async (input: URL, init: RequestInit) => {
    const url = new URL(input);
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
      accountId === (current.activeAccount?.id ?? null);
    if (path === "/internal/v1/session/confirm") {
      await beforeConfirm?.(calls.at(-1)!);
      const previous = receipts.get(body.attemptId);
      if (previous)
        return previous.token === token
          ? Response.json(previous.session)
          : error("ACCOUNT_ACCESS_DENIED", 403);
      if (!matches) return error("ACCOUNT_CHANGED", 409);
      const activeAccount = body.provider === "kugou" ? otherAccount : account;
      const session = {
        activeAccount,
        accounts: [activeAccount],
        revision: current.revision + 1,
      };
      sessions.set(token, session);
      receipts.set(body.attemptId, { token, session });
      return Response.json(session);
    }
    if (path === "/internal/v1/session" && method === "GET") {
      return Response.json({ ...current, credential: "private-session-extra" });
    }
    if (current.revision === 0) return error("SESSION_EXPIRED", 401);
    if (!matches) return error("ACCOUNT_CHANGED", 409);
    if (path === "/internal/v1/session/active-credential") {
      return Response.json({
        accountId,
        provider: current.activeAccount!.provider,
        credential: PLATFORM_CREDENTIAL,
      });
    }
    if (path === "/internal/v1/session" && method === "DELETE") {
      sessions.delete(token);
      return new Response(null, { status: 204 });
    }
    const targetId = method === "PUT" ? body.accountId : path.split("/").at(-1);
    const target = current.accounts.find(({ id }) => id === targetId);
    if (!target) return error("ACCOUNT_ACCESS_DENIED", 403);
    const session =
      method === "PUT"
        ? {
            activeAccount: target,
            accounts: current.accounts,
            revision: current.revision + 1,
          }
        : {
            activeAccount:
              current.activeAccount?.id === targetId
                ? null
                : current.activeAccount,
            accounts: current.accounts.filter(({ id }) => id !== targetId),
            revision: current.revision + 1,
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
      providerUserId: "123",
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

test("QR confirmation is browser-bound, projects the DTO and can replay a lost cookie response", async (t) => {
  const { calls } = fakeBackend(t);
  const api = createAuthHandlers(fixture());
  const binding = await openBrowser();
  const another = await openBrowser();
  const started = await api.start(startRequest(binding));
  assert.equal(started.status, 201);
  const attempt: AuthAttempt = await started.json();
  assert.deepEqual(Object.keys(attempt).sort(), [
    "expiresAt",
    "id",
    "pollAfterMs",
    "qrUrl",
    "status",
  ]);
  const path = `${ATTEMPT}/${attempt.id}/poll`;
  await expectError(
    await api.action(
      request(path, "POST", { cookies: another }),
      attempt.id,
      "poll",
    ),
    404,
    "RESOURCE_NOT_FOUND",
  );
  const first = await api.action(
    request(path, "POST", { cookies: binding }),
    attempt.id,
    "poll",
  );
  assert.equal(first.status, 200);
  const site = cookie(first, "lunarchant_session");
  const result = await first.json();
  assert.equal(result.status, "confirmed");
  assert.equal(result.session.activeAccount.id, account.id);
  assert.ok(!JSON.stringify(result).includes(PLATFORM_CREDENTIAL));
  assert.ok(!JSON.stringify(result).includes(INTERNAL_TOKEN));
  assert.ok(!JSON.stringify(result).includes("private-qr-key"));

  const replay = await api.action(
    request(path, "POST", { cookies: binding }),
    attempt.id,
    "poll",
  );
  assert.equal(cookie(replay, "lunarchant_session"), site);
  assert.deepEqual(await replay.json(), result);
  const confirms = calls.filter(({ path }) => path.endsWith("/confirm"));
  assert.equal(confirms.length, 1);
  assert.equal(confirms[0].headers.get("X-Session-Revision"), "0");
  assert.equal(confirms[0].headers.get("X-Account-Id"), null);
  assert.equal(confirms[0].headers.get("X-Session-Token"), site.split("=")[1]);
  const session = await getSession(
    request("/session", "GET", { cookies: `${binding}; ${site}` }),
  );
  assert.deepEqual(await session.json(), result.session);
});

test("Kugou SMS uses the saved phone and only returns public challenge fields", async (t) => {
  fakeBackend(t);
  const base = fixture();
  const api = createAuthHandlers(
    fixture({
      async startAuth(input) {
        const result = await base.startAuth(input);
        result.attempt.status = "challenge_required";
        result.attempt.challenge = {
          vType: 23,
          txAppId: "fixture-app",
          sid: "private-sid",
        };
        return result;
      },
      async submitChallenge(state, result) {
        assert.equal(state.context.phone, "13800138000");
        assert.deepEqual(result, {
          ticket: "fixture-ticket",
          randstr: "fixture-rand",
        });
        return { ...state, attempt: { ...state.attempt, status: "sms_sent" } };
      },
      async verifyAuth(state, code) {
        assert.equal(state.context.phone, "13800138000");
        assert.equal(code, "123456");
        return confirmed(state);
      },
    }),
  );
  const binding = await openBrowser();
  const start = await api.start(startRequest(binding, true));
  const attempt = await start.json();
  assert.deepEqual(attempt.challenge, { vType: 23, txAppId: "fixture-app" });
  const limited = await api.start(startRequest(await openBrowser(), true));
  await expectError(limited, 429, "REQUEST_LIMITED");
  assert.match(limited.headers.get("Retry-After") ?? "", /^\d+$/);
  const path = `${ATTEMPT}/${attempt.id}`;
  const challenge = await api.action(
    request(`${path}/challenge`, "POST", {
      cookies: binding,
      json: {
        result: {
          ticket: "fixture-ticket",
          randstr: "fixture-rand",
          eventId: "ignored",
        },
      },
    }),
    attempt.id,
    "challenge",
  );
  assert.equal((await challenge.json()).status, "sms_sent");
  const verify = await api.action(
    request(`${path}/verify`, "POST", {
      cookies: binding,
      json: { code: "123456", phone: "13900139000" },
    }),
    attempt.id,
    "verify",
  );
  assert.equal((await verify.json()).status, "confirmed");
  cookie(verify, "lunarchant_session");
});

test("cancellation and supersession stop results that are still waiting on the platform", async (t) => {
  const { calls } = fakeBackend(t);
  const held = deferred();
  const entered = deferred();
  const api = createAuthHandlers(
    fixture({
      async pollAuth(state) {
        entered.release();
        await held.promise;
        return confirmed(state);
      },
    }),
  );
  const binding = await openBrowser();
  const original = await (await api.start(startRequest(binding))).json();
  const path = `${ATTEMPT}/${original.id}`;
  const old = api.action(
    request(`${path}/poll`, "POST", { cookies: binding }),
    original.id,
    "poll",
  );
  await entered.promise;
  const next = await (
    await api.start(startRequest(binding, true, "13800138001"))
  ).json();
  held.release();
  await expectError(await old, 409, "INVALID_AUTH_STATE");
  const cancel = await api.cancel(
    request(`${ATTEMPT}/${next.id}`, "DELETE", { cookies: binding }),
    next.id,
  );
  assert.equal(cancel.status, 204);
  await expectError(
    await api.action(
      request(`${ATTEMPT}/${next.id}/verify`, "POST", {
        cookies: binding,
        json: { code: "123456" },
      }),
      next.id,
      "verify",
    ),
    404,
    "RESOURCE_NOT_FOUND",
  );
  assert.equal(calls.filter(({ path }) => path.endsWith("/confirm")).length, 0);
});

test("a newer login waits for an already submitted Java confirmation and suppresses its old response", async (t) => {
  const confirmationEntered = deferred();
  const allowConfirmation = deferred();
  const { sessions } = fakeBackend(t, async (call) => {
    const body = call.body as { provider: string };
    if (body.provider === "netease") {
      confirmationEntered.release();
      await allowConfirmation.promise;
    }
  });
  const binding = await openBrowser();
  sessions.set("existing-fixture", {
    activeAccount: account,
    accounts: [account],
    revision: 1,
  });
  const cookies = `${binding}; lunarchant_session=existing-fixture`;
  const base = fixture();
  let starts = 0;
  const api = createAuthHandlers(
    fixture({
      async startAuth(input) {
        starts++;
        return base.startAuth(input);
      },
    }),
  );
  const first = await (await api.start(startRequest(cookies))).json();
  const old = api.action(
    request(`${ATTEMPT}/${first.id}/poll`, "POST", { cookies }),
    first.id,
    "poll",
  );
  await confirmationEntered.promise;
  const next = api.start(startRequest(cookies, true, "13800138002"));
  await setImmediate();
  assert.equal(starts, 1);
  allowConfirmation.release();
  const obsolete = await old;
  await expectError(obsolete, 409, "INVALID_AUTH_STATE");
  assert.deepEqual(obsolete.headers.getSetCookie(), []);
  const newest = await (await next).json();
  const verified = await api.action(
    request(`${ATTEMPT}/${newest.id}/verify`, "POST", {
      cookies,
      json: { code: "123456" },
    }),
    newest.id,
    "verify",
  );
  assert.equal(verified.status, 200);
  assert.equal(
    (await verified.json()).session.activeAccount.id,
    otherAccount.id,
  );
  assert.equal(sessions.get("existing-fixture")?.revision, 3);
});

test("expired attempts return the terminal state without calling a platform operation", async (t) => {
  fakeBackend(t);
  const base = fixture();
  const api = createAuthHandlers(
    fixture({
      async startAuth(input) {
        const result = await base.startAuth(input);
        result.attempt.expiresAt = new Date(Date.now() - 1000).toISOString();
        return result;
      },
      async pollAuth() {
        assert.fail("expired attempt was polled");
      },
    }),
  );
  const binding = await openBrowser();
  const attempt = await (await api.start(startRequest(binding))).json();
  const path = `${ATTEMPT}/${attempt.id}/poll`;
  const result = await api.action(
    request(path, "POST", { cookies: binding }),
    attempt.id,
    "poll",
  );
  assert.equal((await result.json()).status, "expired");
  assert.deepEqual(result.headers.getSetCookie(), []);
});

test("session writes reject other origins and stale revisions, then switch from no active account and revoke", async (t) => {
  const { calls, sessions } = fakeBackend(t);
  const binding = await openBrowser();
  sessions.set("fixture-token", {
    activeAccount: account,
    accounts: [account, otherAccount],
    revision: 1,
  });
  const cookies = `${binding}; lunarchant_session=fixture-token`;
  const path = `/session/accounts/${account.id}`;
  await expectError(
    await unlinkAccount(
      request(path, "DELETE", {
        cookies,
        accountId: account.id,
        revision: "1",
        origin: "https://another.test",
      }),
      account.id,
    ),
    403,
    "ACCOUNT_ACCESS_DENIED",
  );
  assert.equal(calls.length, 0);
  const removed = await unlinkAccount(
    request(path, "DELETE", { cookies, accountId: account.id, revision: "1" }),
    account.id,
  );
  assert.deepEqual(await removed.json(), {
    activeAccount: null,
    accounts: [otherAccount],
    revision: 2,
  });
  await expectError(
    await switchAccount(
      request("/session/active-account", "PUT", {
        cookies,
        accountId: account.id,
        revision: "1",
        json: { accountId: otherAccount.id },
      }),
    ),
    409,
    "ACCOUNT_CHANGED",
  );

  const switched = await switchAccount(
    request("/session/active-account", "PUT", {
      cookies,
      revision: "2",
      json: { accountId: otherAccount.id },
    }),
  );
  assert.equal((await switched.json()).activeAccount.id, otherAccount.id);
  const setter = calls.find(({ method }) => method === "PUT")!;
  assert.equal(setter.headers.get("X-Session-Revision"), "2");
  assert.equal(setter.headers.get("X-Account-Id"), null);
  const ended = await logout(
    request("/session", "DELETE", {
      cookies,
      accountId: otherAccount.id,
      revision: "3",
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
  await expectError(
    await logout(request("/session", "DELETE", { cookies, revision: "3" })),
    401,
    "SESSION_EXPIRED",
  );
});

test("internal helpers enforce scope and expose raw responses only on the server", async (t) => {
  const { calls, sessions } = fakeBackend(t);
  sessions.set("fixture-token", {
    activeAccount: account,
    accounts: [account],
    revision: 1,
  });
  const options = { cookies: "lunarchant_session=fixture-token" };
  await assert.rejects(
    requireActiveAccount(request("/session", "GET", options)),
    { code: "INVALID_REQUEST" },
  );
  const auth = await requireActiveAccount(request("/session", "GET", options), {
    allowMissingAccountHeaders: true,
  });
  assert.equal(
    (await getActiveCredential(auth)).credential,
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
