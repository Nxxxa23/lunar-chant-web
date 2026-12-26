import "server-only";

import { randomBytes } from "node:crypto";
import type {
  AuthAttempt,
  AuthFlow,
  MusicProvider,
  PlatformAuthResult,
  PlatformAuthState,
  QqAuthChannel,
  SessionView,
} from "@/shared/contracts";
import {
  AccountHttpError,
  publicOrigin,
  readCookie,
  writeCookie,
} from "./http";

const PRELOGIN_COOKIE = "lunarchant_prelogin";
const MAX_BROWSERS = 4096;
const REPLAY_WINDOW_MS = 5 * 60_000;
const SMS_INTERVAL_MS = 10_000;

export type LoginAttempt = {
  provider: MusicProvider;
  flow: AuthFlow;
  channel?: QqAuthChannel;
  controller?: AbortController;
  cancelUpstream?: () => void;
  expires: number;
  queue: Promise<void>;
  state?: PlatformAuthState;
  confirmation?: NonNullable<PlatformAuthResult["confirmed"]>;
  targetAccountId?: string;
  token?: string;
  originalSession?: SessionView;
  confirmedSession?: SessionView;
  nextPollAt: number;
};

type BrowserState = {
  current?: LoginAttempt;
  queue: Promise<void>;
  pending: number;
  signedIn?: boolean;
};
const globals = globalThis as typeof globalThis & {
  lunarchantPrelogin?: Map<string, BrowserState>;
  lunarchantSmsStarts?: Map<string, number>;
};
const browsers = (globals.lunarchantPrelogin ??= new Map<
  string,
  BrowserState
>());
const smsStarts = (globals.lunarchantSmsStarts ??= new Map<string, number>());

export function reserveSms(provider: MusicProvider, phone: string): void {
  const now = Date.now();
  for (const [key, retryAt] of smsStarts) {
    if (retryAt <= now) smsStarts.delete(key);
  }
  const key = `${provider}:${phone}`;
  const retryAt = smsStarts.get(key);
  if (retryAt || smsStarts.size >= MAX_BROWSERS) {
    throw new AccountHttpError(
      429,
      "REQUEST_LIMITED",
      "短信请求过于频繁，请稍后重试",
      Math.ceil(((retryAt ?? now + SMS_INTERVAL_MS) - now) / 1000),
    );
  }
  smsStarts.set(key, now + SMS_INTERVAL_MS);
}

export function newToken(): string {
  return randomBytes(32).toString("base64url");
}

function browserId(request: Request): string | undefined {
  const id = readCookie(request, PRELOGIN_COOKIE);
  return id?.length === 43 ? id : undefined;
}

export function issueBrowserCookie(
  request: Request,
  response: Response,
  id = newToken(),
): void {
  if (!browserId(request))
    writeCookie(
      response,
      publicOrigin(request),
      PRELOGIN_COOKIE,
      id,
      "/api/v1",
    );
}

export function beginAttempt(
  request: Request,
  provider: MusicProvider,
  flow: AuthFlow,
  channel?: QqAuthChannel,
) {
  const id = browserId(request) ?? newToken();
  const browser = loadBrowser(id);
  const attempt: LoginAttempt = {
    provider,
    flow,
    channel,
    controller: channel ? new AbortController() : undefined,
    queue: Promise.resolve(),
    expires: Date.now() + REPLAY_WINDOW_MS,
    nextPollAt: 0,
  };
  clearCurrentAttempt(browser);
  browser.current = attempt;
  return { id, browser, attempt };
}

export function clearCurrentAttempt(browser: BrowserState): void {
  const current = browser.current;
  browser.current = undefined;
  current?.controller?.abort();
  current?.cancelUpstream?.();
}

function loadBrowser(id: string): BrowserState {
  for (const [key, browser] of browsers) {
    if (
      key !== id && !browser.pending &&
      (!browser.current ||
        browser.current.expires + REPLAY_WINDOW_MS <= Date.now())
    ) {
      browsers.delete(key);
    }
  }
  let browser = browsers.get(id);
  if (!browser) {
    if (browsers.size >= MAX_BROWSERS) {
      throw new AccountHttpError(
        429,
        "REQUEST_LIMITED",
        "登录请求过多，请稍后重试",
      );
    }
    browser = { queue: Promise.resolve(), pending: 0 };
    browsers.set(id, browser);
  }
  return browser;
}

export function findAttempt(request: Request, id: string) {
  const owner = browserId(request);
  const browser = owner && browsers.get(owner);
  const attempt = browser && browser.current;
  if (
    !browser ||
    !attempt ||
    attempt.state?.attempt.id !== id ||
    attempt.expires + REPLAY_WINDOW_MS <= Date.now()
  ) {
    throw new AccountHttpError(
      404,
      "RESOURCE_NOT_FOUND",
      "登录尝试不存在，请重新开始",
    );
  }
  return { browser, attempt };
}

export function checkCurrent(
  browser: BrowserState,
  attempt: LoginAttempt,
  request: Request,
): void {
  if (browser.current !== attempt || request.signal.aborted) {
    throw new AccountHttpError(
      409,
      "INVALID_AUTH_STATE",
      "登录尝试已取消或更换",
    );
  }
}

export function serializeAttempt<T>(
  attempt: LoginAttempt,
  run: () => Promise<T>,
): Promise<T> {
  const task = attempt.queue.then(run);
  attempt.queue = task.then(
    () => undefined,
    () => undefined,
  );
  return task;
}

export function serializeMutation<T>(
  browser: BrowserState,
  run: () => Promise<T>,
): Promise<T> {
  browser.pending++;
  const task = browser.queue.then(run).finally(() => {
    browser.pending--;
  });
  browser.queue = task.then(
    () => undefined,
    () => undefined,
  );
  return task;
}

export function changeBrowserSession<T>(
  request: Request,
  run: (browser?: BrowserState) => Promise<T>,
  create = false,
): Promise<T> {
  const id = browserId(request);
  const browser = id ? (create ? loadBrowser(id) : browsers.get(id)) : undefined;
  if (!browser) return run();

  const task = serializeMutation(browser, async () => {
    const result = await run(browser);
    clearCurrentAttempt(browser);
    return result;
  });
  if (create) void task.finally(() => {
    if (!browser.pending) browser.signedIn = false;
  }).catch(() => undefined);
  return task;
}

export function publicAttempt(
  attempt: AuthAttempt,
  session?: SessionView,
): AuthAttempt {
  const { id, status, expiresAt, qrUrl, pollAfterMs, challenge } = attempt;
  const view: AuthAttempt = { id, status, expiresAt };
  if (status === "pending" || status === "scanned") {
    if (typeof qrUrl === "string") view.qrUrl = qrUrl;
    if (typeof pollAfterMs === "number" && Number.isFinite(pollAfterMs))
      view.pollAfterMs = pollAfterMs;
  }
  if (
    status === "challenge_required" &&
    challenge &&
    typeof challenge.vType === "number" &&
    typeof challenge.txAppId === "string"
  ) {
    view.challenge = { vType: challenge.vType, txAppId: challenge.txAppId };
  }
  if (status === "confirmed" && session) view.session = session;
  return view;
}
