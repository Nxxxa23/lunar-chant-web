import "server-only";

import type {
  AuthAttempt,
  PlatformAuthContext,
  PlatformAuthResult,
  QqAuthChannel,
} from "@/shared/contracts";
import { encodeQqGatewayCredential, qqGatewayConfigured, qqGatewayRequest } from "./qqGateway";
import { createMusicQr, pollMusicQr } from "./qqSdkAuth";
import { PlatformError } from "./request";

function invalidResponse() {
  return new PlatformError(
    502,
    "PLATFORM_INVALID_RESPONSE",
    "QQ音乐未返回有效的授权信息。",
  );
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw invalidResponse();
  return value as Record<string, unknown>;
}

function qrImage(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= 1_000_000 &&
    /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value)
  );
}

function upstreamAttempt(context: PlatformAuthContext) {
  const { qqAttemptId: attemptId, channel } = context;
  if (!attemptId || !channel) {
    throw new PlatformError(
      409,
      "INVALID_AUTH_STATE",
      "QQ音乐授权尝试已失效。",
    );
  }
  return { attemptId, channel };
}

export async function startQqAuth(
  attempt: AuthAttempt,
  channel: QqAuthChannel,
): Promise<PlatformAuthResult> {
  if (!qqGatewayConfigured()) return createMusicQr(attempt, channel);
  const payload = record(await qqGatewayRequest("/auth/attempts", { channel }));
  const { attemptId, qrUrl, expiresAt, pollAfterMs = 1800 } = payload;
  const upstreamExpiry =
    typeof expiresAt === "string" ? Date.parse(expiresAt) : NaN;
  if (
    typeof attemptId !== "string" ||
    !/^[!-~]{1,256}$/.test(attemptId) ||
    !qrImage(qrUrl) ||
    !Number.isFinite(upstreamExpiry) ||
    upstreamExpiry <= Date.now() ||
    typeof pollAfterMs !== "number" ||
    !Number.isInteger(pollAfterMs) ||
    pollAfterMs < 250 ||
    pollAfterMs > 30_000
  )
    throw invalidResponse();
  return {
    attempt: {
      ...attempt,
      qrUrl,
      pollAfterMs,
      expiresAt: new Date(
        Math.min(Date.parse(attempt.expiresAt), upstreamExpiry),
      ).toISOString(),
    },
    context: { flow: "qr", channel, qqAttemptId: attemptId },
  };
}

export async function pollQqAuth(
  attempt: AuthAttempt,
  context: PlatformAuthContext,
): Promise<PlatformAuthResult> {
  if (context.qqQr) return pollMusicQr(attempt, context);
  const payload = record(
    await qqGatewayRequest("/auth/attempts/poll", upstreamAttempt(context)),
  );
  const { status } = payload;
  if (status === "pending" || status === "scanned") {
    return { attempt: { ...attempt, status }, context };
  }
  const terminal = { id: attempt.id, expiresAt: attempt.expiresAt };
  const terminalContext = { flow: "qr", channel: context.channel } as const;
  if (status === "failed" || status === "expired") {
    return { attempt: { ...terminal, status }, context: terminalContext };
  }
  if (status !== "confirmed") throw invalidResponse();
  const { providerUserId, nickname, avatarUrl, vip, credential } = record(
    payload.confirmed,
  );
  if (
    typeof providerUserId !== "string" ||
    providerUserId.length > 255 ||
    !providerUserId ||
    providerUserId === "0" ||
    /[\s\p{Cc}]/u.test(providerUserId) ||
    typeof nickname !== "string" ||
    nickname.length > 255 ||
    (avatarUrl !== null &&
      (typeof avatarUrl !== "string" || avatarUrl.length > 2048)) ||
    typeof vip !== "boolean" ||
    typeof credential !== "string"
  )
    throw invalidResponse();
  const avatar =
    typeof avatarUrl === "string" ? URL.parse(avatarUrl) : undefined;
  if (
    avatarUrl !== null &&
    (!avatar ||
      avatar.protocol !== "https:" ||
      avatar.username ||
      avatar.password)
  )
    throw invalidResponse();
  return {
    attempt: { ...terminal, status },
    context: terminalContext,
    confirmed: {
      providerUserId,
      nickname,
      avatarUrl,
      vip,
      credential: encodeQqGatewayCredential(credential),
    },
  };
}

export async function cancelQqAuth(
  context: PlatformAuthContext,
): Promise<void> {
  await qqGatewayRequest("/auth/attempts/cancel", upstreamAttempt(context));
}
