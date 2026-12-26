import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { test } from "node:test";
import {
  pollAuth,
  startAuth,
  submitChallenge,
  verifyAuth,
} from "../../src/server/platform/auth";
import {
  PlatformError,
  withPlatformRequest,
} from "../../src/server/platform/request";

const netease = createRequire(import.meta.url)(
  "@neteasecloudmusicapienhanced/api",
);

const expired = {
  id: "expired-1",
  status: "sms_sent",
  expiresAt: "2000-01-01T00:00:00.000Z",
} as const;

test(
  "cancelling a QR operation aborts the SDK's underlying HTTP request",
  { timeout: 6000 },
  async (t) => {
    const server = createServer();
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    t.after(() => {
      server.closeAllConnections();
      server.close();
    });
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const controller = new AbortController();
    const closed = new Promise<void>((resolve) => {
      server.once("request", (_request, response) => {
        response.once("close", resolve);
        controller.abort();
      });
    });
    const nativeKey = netease.login_qr_key;
    t.mock.method(netease, "login_qr_key", () =>
      nativeKey({
        domain: `http://127.0.0.1:${address.port}`,
        crypto: "api",
      }),
    );
    await assert.rejects(
      withPlatformRequest("qr-cancel-fixture", controller.signal, () =>
        startAuth({ provider: "netease", flow: "qr" }),
      ),
      { name: "AbortError" },
    );
    await closed;
  },
);

test("a confirmed QR without a verified Netease user ID cannot create a binding", async (t) => {
  t.mock.method(netease, "login_qr_check", async () => ({
    body: { code: 803, cookie: "MUSIC_U=fixture" },
  }));
  t.mock.method(netease, "login_status", async () => ({
    body: { data: { account: null, profile: null } },
  }));
  await assert.rejects(
    pollAuth({
      provider: "netease",
      attempt: {
        id: "qr-fixture",
        status: "pending",
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      },
      context: { flow: "qr", qrKey: "identity-fixture" },
    }),
    { code: "PLATFORM_IDENTITY_UNAVAILABLE" },
  );
});

test("Netease QR creation retries a temporary key request failure", async (t) => {
  const requestKey = t.mock.method(netease, "login_qr_key", async () => {
    if (requestKey.mock.callCount() === 0) {
      throw { status: 502, body: { code: 502, msg: "upstream unavailable" } };
    }
    return { status: 200, body: { data: { unikey: "fixture-key" } } };
  });
  const createImage = t.mock.method(netease, "login_qr_create", async () => ({
    status: 200,
    body: {
      data: {
        qrurl: "https://music.163.com/",
        qrimg: "data:image/png;base64,AA==",
      },
    },
  }));

  const result = await startAuth({ provider: "netease", flow: "qr" });

  assert.equal(requestKey.mock.callCount(), 2);
  assert.equal(createImage.mock.callCount(), 1);
  assert.equal(result.attempt.status, "pending");
  assert.equal(result.attempt.qrUrl, "data:image/png;base64,AA==");
  assert.equal(result.context.qrKey, "fixture-key");
});

test("expired attempts stop before calling a platform", async () => {
  const result = await verifyAuth(
    { provider: "kugou", attempt: expired, context: { flow: "sms" } },
    "123456",
  );
  assert.equal(result.attempt.status, "expired");
  assert.deepEqual(result.context, { flow: "sms" });
  assert.equal(result.confirmed, undefined);
});

test("a Netease service outage and a login connection failure retain their stages", async (t) => {
  const state = {
    provider: "netease",
    attempt: {
      id: "sms-fixture",
      status: "sms_sent",
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    },
    context: { flow: "sms", phone: "13800138000" },
  } as const;
  const verify = t.mock.method(netease, "captcha_verify", async () => {
    throw { status: 503, body: { code: 503, message: "Service unavailable" } };
  });
  await assert.rejects(verifyAuth(state, "123456"), {
    status: 502,
    code: "UPSTREAM_UNAVAILABLE",
    details: {
      operation: "netease-sms-captcha-verify",
      sdkStatus: 503,
      upstreamCode: 503,
      connectionCode: undefined,
    },
  });

  verify.mock.mockImplementation(async () => ({
    body: { code: 200, data: true },
  }));
  t.mock.method(netease, "login_cellphone", async () => {
    throw {
      status: 502,
      body: { code: 502, msg: "connect ECONNRESET 127.0.0.1" },
    };
  });
  await assert.rejects(verifyAuth(state, "123456"), {
    status: 502,
    code: "PLATFORM_CONNECT_FAILED",
    details: {
      operation: "netease-sms-login",
      sdkStatus: 502,
      upstreamCode: undefined,
      connectionCode: "ECONNRESET",
    },
  });
});

test("Kugou keeps distinct SMS limits and invalid or expired code responses", async (t) => {
  let code = 20015;
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ status: 0, errcode: code }),
  );
  await assert.rejects(
    startAuth({ provider: "kugou", flow: "sms", phone: "13800138000" }),
    {
      status: 429,
      code: "PLATFORM_RATE_LIMITED",
      message: /明天/,
    },
  );
  const state = {
    provider: "kugou",
    attempt: {
      id: "sms-fixture",
      status: "sms_sent",
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    },
    context: { flow: "sms", phone: "13800138000" },
  } as const;
  code = 20020;
  await assert.rejects(verifyAuth(state, "123456"), {
    status: 400,
    code: "INVALID_CODE",
    message: /已失效/,
  });
  code = 20021;
  await assert.rejects(verifyAuth(state, "123456"), {
    status: 400,
    code: "INVALID_CODE",
    message: /验证码错误/,
  });
  code = 34567;
  await assert.rejects(verifyAuth(state, "123456"), {
    status: 502,
    code: "UPSTREAM_REQUEST_REJECTED",
    details: {
      operation: "/v7/login_by_verifycode",
      provider: "kugou",
      upstreamStatus: 200,
      upstreamCode: 34567,
      upstreamState: 0,
    },
  });
});

test("rejects unsupported flows and invalid phone numbers", async () => {
  await assert.rejects(
    startAuth({ provider: "qq", flow: "sms" }),
    (error: unknown) =>
      error instanceof PlatformError && error.code === "AUTH_FLOW_UNSUPPORTED",
  );
  await assert.rejects(
    startAuth({ provider: "kugou", flow: "sms", phone: "0000" }),
    (error: unknown) =>
      error instanceof PlatformError && error.code === "INVALID_PHONE",
  );
});

test("challenge and polling require matching stored platform context", async () => {
  const attempt = {
    id: "auth-1",
    status: "pending",
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  } as const;
  const state = {
    provider: "kugou",
    attempt,
    context: { flow: "sms" },
  } as const;
  await assert.rejects(
    submitChallenge(state, { ticket: "sample", randstr: "sample" }),
    (error: unknown) =>
      error instanceof PlatformError && error.code === "INVALID_AUTH_STATE",
  );
  await assert.rejects(
    pollAuth(state),
    (error: unknown) =>
      error instanceof PlatformError && error.code === "INVALID_AUTH_STATE",
  );
});
