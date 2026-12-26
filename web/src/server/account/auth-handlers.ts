import "server-only";

import type {
  AuthAttempt,
  PlatformAuthInput,
  PlatformAuthResult,
  PlatformAuthState,
} from "@/shared/contracts";
import {
  PlatformError,
  reportPlatformFailure,
  withPlatformRequest,
} from "@/server/platform/request";
import {
  internalRequest,
  readSession,
  matchBindingHeaders,
  SESSION_COOKIE,
  sessionView,
} from "./client";
import {
  AccountHttpError,
  accountChanged,
  accountResponse,
  asRecord,
  invalidRequest,
  jsonObject,
  readCookie,
  requestIdFor,
  sessionExpired,
} from "./http";
import {
  beginAttempt,
  checkCurrent,
  clearCurrentAttempt,
  findAttempt,
  issueBrowserCookie,
  publicAttempt,
  reserveSms,
  serializeAttempt,
  serializeMutation,
  type LoginAttempt,
} from "./prelogin";

type AuthPlatform = {
  startAuth(input: PlatformAuthInput): Promise<PlatformAuthResult>;
  pollAuth(state: PlatformAuthState): Promise<PlatformAuthResult>;
  cancelAuth?(state: PlatformAuthState): Promise<void>;
  submitChallenge(
    state: PlatformAuthState,
    result: unknown,
  ): Promise<PlatformAuthResult>;
  verifyAuth(
    state: PlatformAuthState,
    code: string,
  ): Promise<PlatformAuthResult>;
};

type Operation = "poll" | "challenge" | "verify";
type Browser = ReturnType<typeof beginAttempt>["browser"];
const ATTEMPT_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function upstreamError(operation: string): AccountHttpError {
  return new AccountHttpError(
    502,
    "UPSTREAM_UNAVAILABLE",
    "暂时无法连接音乐平台，请重试",
    undefined,
    { operation },
  );
}

async function platformCall(
  request: Request,
  operation: string,
  run: () => Promise<PlatformAuthResult>,
  attemptSignal?: AbortSignal,
): Promise<PlatformAuthResult> {
  const requestId = requestIdFor(request);
  try {
    const signal = attemptSignal
      ? AbortSignal.any([request.signal, attemptSignal])
      : request.signal;
    return await withPlatformRequest(requestId, signal, run, operation === "qq-qr-poll" ? 28_000 : undefined);
  } catch (error) {
    reportPlatformFailure(operation, error, requestId);
    if (
      error instanceof Error &&
      error.name === "PlatformError" &&
      "status" in error &&
      typeof error.status === "number" &&
      Number.isInteger(error.status) &&
      error.status >= 400 &&
      error.status <= 599 &&
      "code" in error &&
      typeof error.code === "string" &&
      /^[A-Z][A-Z0-9_]{0,63}$/.test(error.code)
    ) {
      throw new AccountHttpError(
        error.status,
        error.code,
        error.message,
        undefined,
        (error instanceof PlatformError && error.details) || { operation },
      );
    }
    throw upstreamError(operation);
  }
}

function wrongState(): AccountHttpError {
  return new AccountHttpError(
    409,
    "INVALID_AUTH_STATE",
    "当前登录尝试无法执行此操作",
  );
}

function savePlatformResult(
  record: LoginAttempt,
  result: PlatformAuthResult,
): AuthAttempt {
  const { attempt, context, confirmed } = result;
  const expires = Date.parse(attempt.expiresAt);
  if (
    !ATTEMPT_ID.test(attempt.id) ||
    !Number.isFinite(expires) ||
    (record.state && record.state.attempt.id !== attempt.id) ||
    context.flow !== record.flow ||
    ((attempt.status === "pending" || attempt.status === "scanned") &&
      context.channel !== record.channel) ||
    (attempt.status === "confirmed" && !confirmed)
  )
    throw upstreamError(record.provider + "-" + record.flow + "-result");
  record.expires = record.state ? Math.min(record.expires, expires) : expires;
  const expired = record.expires <= Date.now() || attempt.status === "expired";
  const state = {
    ...attempt,
    expiresAt: new Date(record.expires).toISOString(),
  };
  if (expired) state.status = "expired";
  if (expired && attempt.status !== "expired") record.cancelUpstream?.();
  record.confirmation = state.status === "confirmed" ? confirmed : undefined;
  const terminal = ["confirmed", "failed", "expired"].includes(state.status);
  if (terminal) record.cancelUpstream = undefined;
  record.state = {
    provider: record.provider,
    attempt: state,
    context: terminal ? { flow: record.flow } : context,
  };
  return state;
}

async function requireAttemptSession(
  request: Request,
  record: LoginAttempt,
  replay = false,
) {
  const token = readCookie(request, SESSION_COOKIE);
  const expected = replay ? record.confirmedSession : record.originalSession;
  if (!token || !expected?.user) throw sessionExpired();
  if (token !== record.token) throw accountChanged();
  const current = await readSession(token, requestIdFor(request));
  if (!current.user) throw sessionExpired();
  if (
    current.user.id !== expected.user.id ||
    current.revision !== expected.revision ||
    current.bindingRevision !== expected.bindingRevision
  ) {
    throw accountChanged();
  }
  return current;
}

async function finishAttempt(
  request: Request,
  browser: Browser,
  record: LoginAttempt,
  attempt: AuthAttempt,
  status: number,
) {
  if (!record.confirmation && !record.confirmedSession)
    return Response.json(publicAttempt(attempt), { status });
  return serializeMutation(browser, async () => {
    checkCurrent(browser, record, request);
    const requestId = requestIdFor(request);
    const sessionToken = record.token;
    const original = record.originalSession;
    if (!sessionToken || !original?.user) throw wrongState();
    const incoming = readCookie(request, SESSION_COOKIE);
    if (!incoming) throw sessionExpired();
    if (incoming !== sessionToken) throw accountChanged();
    if (record.expires <= Date.now()) {
      record.confirmation = undefined;
      return Response.json(publicAttempt({ ...attempt, status: "expired" }), {
        status,
      });
    }

    if (!record.confirmedSession) {
      const confirmed = record.confirmation;
      if (!confirmed) throw wrongState();
      const headers = new Headers({
        "X-Session-Revision": String(original.revision),
      });
      headers.set("X-Account-Id", original.user.id);
      if (record.targetAccountId) {
        const target = original.accounts.find(
          (a) => a.id === record.targetAccountId,
        );
        if (
          !target ||
          target.provider !== record.provider ||
          target.providerUserId !== confirmed.providerUserId
        )
          throw new AccountHttpError(
            409,
            "PLATFORM_ACCOUNT_MISMATCH",
            "请使用原音乐账号重新授权",
          );
      }
      record.confirmedSession = sessionView(
        await internalRequest("/session/confirm", {
          method: "POST",
          sessionToken,
          requestId,
          headers,
          json: {
            attemptId: attempt.id,
            provider: record.provider,
            providerUserId: confirmed.providerUserId,
            nickname: confirmed.nickname,
            avatarUrl: confirmed.avatarUrl,
            vip: confirmed.vip,
            credential: confirmed.credential,
            targetAccountId: record.targetAccountId,
            expectedBindingRevision: original.bindingRevision,
            attemptExpiresAt: new Date(record.expires).toISOString(),
          },
        }),
      );
      record.confirmation = undefined;
    }
    const current = await requireAttemptSession(request, record, true);
    checkCurrent(browser, record, request);
    return Response.json(publicAttempt(attempt, current), { status });
  });
}

export function createAuthHandlers(platform: AuthPlatform) {
  return {
    start(request: Request): Promise<Response> {
      return accountResponse(request, async () => {
        const { provider, flow, channel, phone, targetAccountId } =
          await jsonObject(request);
        if (
          targetAccountId !== undefined &&
          (typeof targetAccountId !== "string" ||
            !/^[1-9]\d{0,18}$/.test(targetAccountId))
        ) {
          throw invalidRequest();
        }
        const qqChannel =
          channel === "qq" || channel === "wechat" ? channel : undefined;
        if (
          (provider !== "netease" && provider !== "kugou" && provider !== "qq") ||
          (flow !== "qr" && flow !== "sms") ||
          (provider === "qq"
            ? flow !== "qr" || qqChannel === undefined
            : channel !== undefined || (flow === "qr" && provider === "kugou"))
        ) {
          throw new AccountHttpError(
            400,
            "AUTH_FLOW_UNSUPPORTED",
            "该平台不支持此登录方式",
          );
        }
        const mobile = typeof phone === "string" ? phone.trim() : "";
        if (flow === "sms" && !/^1\d{10}$/.test(mobile)) {
          throw new AccountHttpError(
            400,
            "INVALID_PHONE",
            "请输入有效的手机号",
          );
        }
        const token = readCookie(request, SESSION_COOKIE);
        const initial = await readSession(token, requestIdFor(request));
        if (!token || !initial.user) throw sessionExpired();
        matchBindingHeaders(request, initial);
        if (
          !targetAccountId &&
          initial.accounts.some((item) => item.provider === provider)
        )
          throw new AccountHttpError(
            409,
            "PLATFORM_ACCOUNT_LIMIT",
            "该平台已有绑定，更换账号前请先解绑",
          );
        const {
          id,
          browser,
          attempt: record,
        } = beginAttempt(request, provider, flow, qqChannel);
        try {
          await browser.queue;
          checkCurrent(browser, record, request);
          record.token = token;
          record.originalSession = initial;
          const current = await requireAttemptSession(request, record);
          if (targetAccountId !== undefined) {
            const target = current.accounts.find(
              (account) => account.id === targetAccountId,
            );
            if (!target)
              throw new AccountHttpError(
                403,
                "ACCOUNT_ACCESS_DENIED",
                "音乐账号不在绑定列表中",
              );
            if (target.provider !== provider)
              throw new AccountHttpError(
                409,
                "PLATFORM_ACCOUNT_MISMATCH",
                "所选音乐账号与平台不同",
              );
            record.targetAccountId = targetAccountId;
          }
          checkCurrent(browser, record, request);
          if (flow === "sms") reserveSms(provider, mobile);
          const result = await platformCall(
            request,
            `${provider}-${flow}-start`,
            () =>
              platform.startAuth({
                provider,
                flow,
                ...(qqChannel ? { channel: qqChannel } : {}),
                ...(flow === "sms" ? { phone: mobile } : {}),
              }),
            record.controller?.signal,
          );
          const { cancelAuth } = platform;
          if (provider === "qq" && cancelAuth && result.context.qqAttemptId) {
            const state: PlatformAuthState = {
              provider,
              attempt: result.attempt,
              context: result.context,
            };
            const requestId = requestIdFor(request);
            record.cancelUpstream = () => {
              record.cancelUpstream = undefined;
              void withPlatformRequest(requestId, AbortSignal.timeout(5000), () =>
                cancelAuth(state),
              ).catch((error: unknown) =>
                reportPlatformFailure("qq-qr-cancel", error, requestId),
              );
            };
          }
          checkCurrent(browser, record, request);
          const attempt = savePlatformResult(record, result);
          const response = await finishAttempt(
            request,
            browser,
            record,
            attempt,
            201,
          );
          checkCurrent(browser, record, request);
          issueBrowserCookie(request, response, id);
          return response;
        } catch (error) {
          if (browser.current === record) clearCurrentAttempt(browser);
          else record.cancelUpstream?.();
          throw error;
        }
      });
    },

    action(
      request: Request,
      id: string,
      operation: Operation,
    ): Promise<Response> {
      return accountResponse(request, async () => {
        const { browser, attempt: record } = findAttempt(request, id);
        return serializeAttempt(record, async () => {
          checkCurrent(browser, record, request);
          const state = record.state;
          if (!state) throw wrongState();
          const incoming = readCookie(request, SESSION_COOKIE);
          if (!incoming) throw sessionExpired();
          if (incoming !== record.token) throw accountChanged();
          if (
            (operation === "poll") !== (record.flow === "qr") ||
            (operation === "challenge" && record.provider !== "kugou")
          )
            throw wrongState();
          const { attempt } = state;
          if (attempt.status !== "confirmed")
            await requireAttemptSession(request, record);
          checkCurrent(browser, record, request);
          if (record.expires <= Date.now()) {
            record.confirmation = undefined;
            record.cancelUpstream?.();
            record.cancelUpstream = undefined;
            record.state = {
              ...state,
              context: { flow: record.flow },
              attempt: { ...attempt, status: "expired" },
            };
            return Response.json(publicAttempt(record.state.attempt));
          }
          if (["confirmed", "expired", "failed"].includes(attempt.status)) {
            return finishAttempt(request, browser, record, attempt, 200);
          }

          let result: PlatformAuthResult;
          if (operation === "poll") {
            if (Date.now() < record.nextPollAt)
              return Response.json(publicAttempt(attempt));
            record.nextPollAt = Date.now() + (attempt.pollAfterMs ?? 1800);
            result = await platformCall(
              request,
              `${record.provider}-qr-poll`,
              () => platform.pollAuth(state),
              record.controller?.signal,
            );
          } else if (operation === "challenge") {
            if (attempt.status !== "challenge_required") throw wrongState();
            const payload = asRecord((await jsonObject(request)).result);
            if (
              !payload ||
              typeof payload.ticket !== "string" ||
              typeof payload.randstr !== "string"
            )
              throw invalidRequest();
            checkCurrent(browser, record, request);
            const { ticket, randstr } = payload;
            result = await platformCall(
              request,
              `${record.provider}-challenge`,
              () => platform.submitChallenge(state, { ticket, randstr }),
            );
          } else {
            if (attempt.status !== "sms_sent") throw wrongState();
            const { code } = await jsonObject(request);
            if (typeof code !== "string" || !/^\d{4,8}$/.test(code.trim()))
              throw invalidRequest();
            checkCurrent(browser, record, request);
            result = await platformCall(
              request,
              `${record.provider}-sms-verify`,
              () => platform.verifyAuth(state, code.trim()),
            );
          }
          checkCurrent(browser, record, request);
          const updated = savePlatformResult(record, result);
          return finishAttempt(request, browser, record, updated, 200);
        });
      });
    },

    cancel(request: Request, id: string): Promise<Response> {
      return accountResponse(request, async () => {
        const { browser, attempt } = findAttempt(request, id);
        if (readCookie(request, SESSION_COOKIE) !== attempt.token)
          throw accountChanged();
        clearCurrentAttempt(browser);
        return new Response(null, { status: 204 });
      });
    },
  };
}
