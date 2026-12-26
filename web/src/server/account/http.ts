import "server-only";

import { randomUUID } from "node:crypto";
import type { ApiErrorBody, PlatformErrorDetails } from "@/shared/contracts";

const requestIds = new WeakMap<Request, string>();
const validRequestId = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const loopbackHosts = new Set(["127.0.0.1", "[::1]", "localhost"]);

export class AccountHttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly retryAfter?: number,
    readonly platform?: PlatformErrorDetails,
  ) {
    super(message);
  }
}

export function requestIdFor(request: Request): string {
  const existing = requestIds.get(request);
  if (existing) return existing;
  const incoming = request.headers.get("X-Request-Id");
  const id =
    incoming && validRequestId.test(incoming) ? incoming : randomUUID();
  requestIds.set(request, id);
  return id;
}

export function normalizeRequestId(value: string | undefined): string {
  return value && validRequestId.test(value) ? value : randomUUID();
}

export function isLoopback(hostname: string): boolean {
  return loopbackHosts.has(hostname);
}

export function configuredOrigin(value: string | undefined): URL | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    if (
      (url.protocol === "https:" || url.protocol === "http:") &&
      !url.username &&
      !url.password &&
      url.pathname === "/" &&
      !url.search &&
      !url.hash
    )
      return url;
  } catch {
    // Invalid deployment values are reported without echoing the setting.
  }
  throw unavailable();
}

export function unavailable(): AccountHttpError {
  return new AccountHttpError(503, "SERVICE_UNAVAILABLE", "账号服务暂时不可用");
}

export function invalidRequest(): AccountHttpError {
  return new AccountHttpError(400, "INVALID_REQUEST", "请求内容无效");
}

export function accountChanged(): AccountHttpError {
  return new AccountHttpError(409, "ACCOUNT_CHANGED", "当前账号或会话已变更");
}

export function sessionExpired(): AccountHttpError {
  return new AccountHttpError(401, "SESSION_EXPIRED", "登录已失效");
}

export function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

export async function jsonObject(
  request: Request,
): Promise<Record<string, unknown>> {
  const body = asRecord(await request.json().catch(() => undefined));
  if (!body) throw invalidRequest();
  return body;
}

export function publicOrigin(request: Request): URL {
  const configured = configuredOrigin(process.env.APP_PUBLIC_ORIGIN);
  if (configured) {
    if (configured.protocol !== "https:" && !isLoopback(configured.hostname)) {
      throw unavailable();
    }
    return configured;
  }
  const local = new URL(request.url);
  if (!isLoopback(local.hostname)) throw unavailable();
  // Next may normalize the URL to localhost even when the browser connects to 127.0.0.1.
  const host = request.headers.get("Host");
  if (!host) return local;
  const origin = configuredOrigin(`${local.protocol}//${host}`);
  if (!origin || !isLoopback(origin.hostname) || origin.port !== local.port)
    throw unavailable();
  return origin;
}

export function readCookie(request: Request, name: string): string | undefined {
  const prefix = `${name}=`;
  const value = request.headers
    .get("Cookie")
    ?.split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(prefix))
    ?.slice(prefix.length);
  return value && /^[A-Za-z0-9_-]{1,512}$/.test(value) ? value : undefined;
}

export function writeCookie(
  response: Response,
  origin: URL,
  name: string,
  value: string,
  path: string,
  maxAge?: number,
): void {
  response.headers.append(
    "Set-Cookie",
    `${name}=${value}; Path=${path}; HttpOnly; SameSite=Lax` +
      (origin.protocol === "https:" ? "; Secure" : "") +
      (maxAge === undefined ? "" : `; Max-Age=${maxAge}`),
  );
}

export function checkWriteOrigin(request: Request) {
  if (request.method !== "GET" && request.method !== "HEAD" &&
      request.headers.get("Origin") !== publicOrigin(request).origin) {
    throw new AccountHttpError(403, "ACCOUNT_ACCESS_DENIED", "请求来源无效");
  }
}

export async function accountResponse(
  request: Request,
  run: () => Promise<Response>,
): Promise<Response> {
  const requestId = requestIdFor(request);
  let response: Response;
  try {
    checkWriteOrigin(request);
    response = await run();
  } catch (error) {
    const failure = error instanceof AccountHttpError ? error : unavailable();
    const body: ApiErrorBody = {
      code: failure.code,
      message: failure.message,
      requestId,
      platform: failure.platform,
    };
    response = Response.json(body, { status: failure.status });
    if (failure.retryAfter !== undefined) {
      response.headers.set("Retry-After", String(failure.retryAfter));
    }
  }
  response.headers.set("Cache-Control", "private, no-store");
  response.headers.set("X-Request-Id", requestId);
  return response;
}
