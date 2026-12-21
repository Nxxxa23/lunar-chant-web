import "server-only";

import type {
  AccountContext,
  AccountSummary,
  MusicProvider,
  SessionView,
} from "@/shared/contracts";
import {
  AccountHttpError,
  accountChanged,
  asRecord,
  configuredOrigin,
  isLoopback,
  normalizeRequestId,
  readCookie,
  requestIdFor,
  sessionExpired,
  unavailable,
} from "./http";

export const SESSION_COOKIE = "lunarchant_session";
const PREFIX = "/internal/v1";
const BACKEND_TIMEOUT_MS = 12_000;

export interface InternalRequestOptions extends RequestInit {
  sessionToken?: string;
  account?: AccountContext;
  requestId?: string;
  json?: unknown;
}

export type ActiveAccount = AccountContext & {
  sessionToken: string;
  session: SessionView;
  requestId?: string;
};

export async function internalFetch(
  path: string,
  options: InternalRequestOptions = {},
): Promise<Response> {
  const origin = configuredOrigin(process.env.APP_INTERNAL_BASE_URL);
  const token = process.env.APP_INTERNAL_TOKEN;
  if (!origin || !isLoopback(origin.hostname) || !token) throw unavailable();
  if (!path.startsWith("/") || path.startsWith("//")) throw unavailable();
  const url = new URL(`${PREFIX}${path}`, origin);
  if (!url.pathname.startsWith(`${PREFIX}/`) || url.hash) throw unavailable();

  const { sessionToken, account, requestId, json, ...init } = options;
  const headers = new Headers(init.headers);
  headers.delete("Cookie");
  headers.delete("X-Session-Token");
  headers.set("Authorization", `Bearer ${token}`);
  headers.set("X-Request-Id", normalizeRequestId(requestId));
  if (sessionToken) headers.set("X-Session-Token", sessionToken);
  if (account) {
    headers.set("X-Account-Id", account.accountId);
    headers.set("X-Session-Revision", String(account.revision));
  }
  const body = json === undefined ? init.body : JSON.stringify(json);
  if (json !== undefined) headers.set("Content-Type", "application/json");

  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), BACKEND_TIMEOUT_MS);
  const signal = init.signal
    ? AbortSignal.any([init.signal, timeout.signal])
    : timeout.signal;
  const requestInit: RequestInit & { duplex?: "half" } = {
    ...init,
    headers,
    body,
    signal,
    cache: "no-store",
    redirect: "error",
  };
  if (body instanceof ReadableStream) requestInit.duplex = "half";
  try {
    return await fetch(url, requestInit);
  } catch {
    throw unavailable();
  } finally {
    clearTimeout(timer);
  }
}

export async function internalRequest<T>(
  path: string,
  options?: InternalRequestOptions,
): Promise<T> {
  return internalJson<T>(await internalFetch(path, options));
}

export async function internalJson<T>(response: Response): Promise<T> {
  if (response.status === 204) return undefined as T;
  const data: unknown = await response.json().catch(() => undefined);
  if (response.ok && data !== undefined) return data as T;
  const error = asRecord(data);
  if (
    response.status >= 400 &&
    response.status <= 599 &&
    error &&
    typeof error.code === "string" &&
    /^[A-Z][A-Z0-9_]{0,63}$/.test(error.code) &&
    typeof error.message === "string" &&
    error.code !== "INTERNAL_UNAUTHORIZED"
  )
    throw new AccountHttpError(response.status, error.code, error.message);
  throw unavailable();
}

function isProvider(value: unknown): value is MusicProvider {
  return value === "netease" || value === "kugou" || value === "qq";
}

function accountSummary(value: unknown): AccountSummary {
  const account = asRecord(value);
  if (
    !account ||
    typeof account.id !== "string" ||
    !isProvider(account.provider) ||
    typeof account.providerUserId !== "string" ||
    typeof account.nickname !== "string" ||
    (account.avatarUrl !== null && typeof account.avatarUrl !== "string") ||
    typeof account.vip !== "boolean"
  )
    throw unavailable();
  return {
    id: account.id,
    provider: account.provider,
    providerUserId: account.providerUserId,
    nickname: account.nickname,
    avatarUrl: account.avatarUrl,
    vip: account.vip,
  };
}

export function sessionView(value: unknown): SessionView {
  const session = asRecord(value);
  if (
    !session ||
    !Array.isArray(session.accounts) ||
    typeof session.revision !== "number" ||
    !Number.isSafeInteger(session.revision) ||
    session.revision < 0
  )
    throw unavailable();
  return {
    activeAccount:
      session.activeAccount === null
        ? null
        : accountSummary(session.activeAccount),
    accounts: session.accounts.map(accountSummary),
    revision: session.revision,
  };
}

export async function readSession(
  sessionToken: string | undefined,
  requestId: string,
): Promise<SessionView> {
  if (!sessionToken) return { activeAccount: null, accounts: [], revision: 0 };
  return sessionView(
    await internalRequest("/session", { sessionToken, requestId }),
  );
}

export function getPublicSession(request: Request): Promise<SessionView> {
  return readSession(
    readCookie(request, SESSION_COOKIE),
    requestIdFor(request),
  );
}

export function matchSessionHeaders(
  request: Request,
  session: SessionView,
): Headers {
  const account = request.headers.get("X-Account-Id");
  const revision = request.headers.get("X-Session-Revision");
  if (
    revision === null ||
    !/^\d+$/.test(revision) ||
    !Number.isSafeInteger(Number(revision))
  ) {
    throw new AccountHttpError(400, "INVALID_REQUEST", "会话修订号无效");
  }
  if (
    account !== (session.activeAccount?.id ?? null) ||
    Number(revision) !== session.revision
  ) {
    throw accountChanged();
  }
  const headers = new Headers({
    "X-Session-Revision": String(session.revision),
  });
  if (account !== null) headers.set("X-Account-Id", account);
  return headers;
}

export async function requireActiveAccount(
  request: Request,
  options?: { allowMissingAccountHeaders?: boolean },
): Promise<ActiveAccount> {
  const sessionToken = readCookie(request, SESSION_COOKIE);
  if (!sessionToken) throw sessionExpired();
  const requestId = requestIdFor(request);
  const session = await readSession(sessionToken, requestId);
  if (session.revision === 0) throw sessionExpired();
  if (!(
    options?.allowMissingAccountHeaders &&
    !request.headers.has("X-Account-Id") &&
    !request.headers.has("X-Session-Revision")
  )) {
    matchSessionHeaders(request, session);
  }
  if (!session.activeAccount)
    throw new AccountHttpError(403, "ACCOUNT_ACCESS_DENIED", "没有活动账号");
  return {
    accountId: session.activeAccount.id,
    revision: session.revision,
    sessionToken,
    session,
    requestId,
  };
}

export async function getActiveCredential(auth: ActiveAccount): Promise<{
  accountId: string;
  provider: MusicProvider;
  credential: string;
}> {
  const result = asRecord(
    await internalRequest("/session/active-credential", {
      sessionToken: auth.sessionToken,
      account: auth,
      requestId: auth.requestId,
    }),
  );
  if (
    !result ||
    !isProvider(result.provider) ||
    typeof result.credential !== "string"
  )
    throw unavailable();
  if (
    result.accountId !== auth.accountId ||
    result.provider !== auth.session.activeAccount?.provider
  )
    throw accountChanged();
  return {
    accountId: auth.accountId,
    provider: result.provider,
    credential: result.credential,
  };
}
