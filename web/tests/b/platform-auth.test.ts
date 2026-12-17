import assert from "node:assert/strict";
import { test } from "node:test";
import {
  pollAuth,
  startAuth,
  submitChallenge,
  verifyAuth,
} from "../../src/server/platform/auth";
import { PlatformError } from "../../src/server/platform/request";

const expired = {
  id: "expired-1",
  status: "sms_sent",
  expiresAt: "2000-01-01T00:00:00.000Z",
} as const;

test("expired attempts stop before calling a platform", async () => {
  const result = await verifyAuth(
    { provider: "kugou", attempt: expired, context: { flow: "sms" } },
    "123456",
  );
  assert.equal(result.attempt.status, "expired");
  assert.deepEqual(result.context, { flow: "sms" });
  assert.equal(result.confirmed, undefined);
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
