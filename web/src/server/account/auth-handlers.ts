import "server-only";

import type {
  AuthAttempt,
  AuthFlow,
  MusicProvider,
  PlatformAuthResult,
  PlatformAuthState,
} from "@/shared/contracts";
import {
  internalRequest,
  readSession,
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
  publicOrigin,
  readCookie,
  requestIdFor,
  writeCookie,
} from "./http";
import {
  beginAttempt,
  checkCurrent,
  findAttempt,
  issueBrowserCookie,
  newToken,
  publicAttempt,
  reserveSms,
  serializeAttempt,
  serializeMutation,
  type LoginAttempt,
} from "./prelogin";

type AuthPlatform = {
  startAuth(input: {
    provider: MusicProvider;
    flow: AuthFlow;
    phone?: string;
  }): Promise<PlatformAuthResult>;
  pollAuth(state: PlatformAuthState): Promise<PlatformAuthResult>;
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

function upstreamError(): AccountHttpError {
  return new AccountHttpError(
    502,
    "UPSTREAM_UNAVAILABLE",
    "暂时无法连接音乐平台，请重试",
  );
}

async function platformCall(
  run: () => Promise<PlatformAuthResult>,
): Promise<PlatformAuthResult> {
  try {
    return await run();
  } catch (error) {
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
      throw new AccountHttpError(error.status, error.code, error.message);
    }
    throw upstreamError();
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
    (attempt.status === "confirmed" && !confirmed)
  )
    throw upstreamError();
  record.expires = record.state ? Math.min(record.expires, expires) : expires;
  const expired = record.expires <= Date.now() || attempt.status === "expired";
  const state = {
    ...attempt,
    expiresAt: new Date(record.expires).toISOString(),
  };
  if (expired) state.status = "expired";
  record.confirmation = state.status === "confirmed" ? confirmed : undefined;
  const terminal = ["confirmed", "failed", "expired"].includes(state.status);
  record.state = {
    provider: record.provider,
    attempt: state,
    context: terminal ? { flow: record.flow } : context,
  };
  return state;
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
    if (!sessionToken || !original) throw wrongState();
    const incoming = readCookie(request, SESSION_COOKIE);
    if (incoming !== record.initialToken && incoming !== sessionToken)
      throw accountChanged();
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
      if (original.activeAccount)
        headers.set("X-Account-Id", original.activeAccount.id);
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
          },
        }),
      );
      record.confirmation = undefined;
    }
    // A replay may recover a lost response, but it must not write a cookie after the session changes.
    const current = await readSession(sessionToken, requestId);
    checkCurrent(browser, record, request);
    if (
      current.revision !== record.confirmedSession.revision ||
      current.activeAccount?.id !== record.confirmedSession.activeAccount?.id
    )
      throw accountChanged();

    const response = Response.json(
      publicAttempt(attempt, record.confirmedSession),
      { status },
    );
    if (incoming !== sessionToken)
      writeCookie(
        response,
        publicOrigin(request),
        SESSION_COOKIE,
        sessionToken,
        "/",
      );
    return response;
  });
}

export function createAuthHandlers(platform: AuthPlatform) {
  return {
    start(request: Request): Promise<Response> {
      return accountResponse(request, async () => {
        const { provider, flow, phone } = await jsonObject(request);
        if (
          (provider !== "netease" && provider !== "kugou") ||
          (flow !== "qr" && flow !== "sms") ||
          (flow === "qr" && provider !== "netease")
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
        if (flow === "sms") reserveSms(provider, mobile);
        const {
          id,
          browser,
          attempt: record,
        } = beginAttempt(request, provider, flow);
        try {
          await browser.queue;
          checkCurrent(browser, record, request);
          record.initialToken = readCookie(request, SESSION_COOKIE);
          record.originalSession = await readSession(
            record.initialToken,
            requestIdFor(request),
          );
          record.token = record.originalSession.revision
            ? record.initialToken
            : newToken();
          checkCurrent(browser, record, request);
          const result = await platformCall(() =>
            platform.startAuth({
              provider,
              flow,
              ...(flow === "sms" ? { phone: mobile } : {}),
            }),
          );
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
          if (browser.current === record) browser.current = undefined;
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
          if (incoming !== record.initialToken && incoming !== record.token)
            throw accountChanged();
          if (
            (operation === "poll") !== (record.flow === "qr") ||
            (operation === "challenge" && record.provider !== "kugou")
          )
            throw wrongState();
          const { attempt } = state;
          if (record.expires <= Date.now()) {
            record.confirmation = undefined;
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
            result = await platformCall(() => platform.pollAuth(state));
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
            result = await platformCall(() =>
              platform.submitChallenge(state, { ticket, randstr }),
            );
          } else {
            if (attempt.status !== "sms_sent") throw wrongState();
            const { code } = await jsonObject(request);
            if (typeof code !== "string" || !/^\d{4,8}$/.test(code.trim()))
              throw invalidRequest();
            checkCurrent(browser, record, request);
            result = await platformCall(() =>
              platform.verifyAuth(state, code.trim()),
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
        const { browser } = findAttempt(request, id);
        browser.current = undefined;
        return new Response(null, { status: 204 });
      });
    },
  };
}
