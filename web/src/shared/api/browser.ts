import type { AccountContext, ApiErrorBody } from "@/shared/contracts";
import { browserUuid } from "@/shared/lib/browserUuid";

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly body: ApiErrorBody,
    public readonly retryAfter?: number,
  ) {
    super(body.message);
    this.name = "ApiError";
  }

  get code() {
    return this.body.code;
  }
  get requestId() {
    return this.body.requestId;
  }
}

type RequestOptions = RequestInit & {
  account?: AccountContext;
  json?: unknown;
};

function isApiErrorBody(value: unknown): value is ApiErrorBody {
  return (
    typeof value === "object" &&
    value !== null &&
    "code" in value &&
    typeof value.code === "string" &&
    "message" in value &&
    typeof value.message === "string" &&
    "requestId" in value &&
    typeof value.requestId === "string"
  );
}

function logRequestFailure(path: string, method: string, error: ApiError) {
  console.warn(
    "[LunarChant API] " +
      JSON.stringify({
        method,
        path,
        status: error.status || undefined,
        code: error.code,
        message: error.message,
        requestId: error.requestId,
        retryAfter: error.retryAfter,
        platform: error.body.platform,
      }),
  );
}

export async function requestJson<T>(
  path: string,
  options: RequestOptions = {},
): Promise<T> {
  if (!path.startsWith("/") || path.startsWith("//") || path.includes("\\")) {
    throw new TypeError("API 路径必须相对于 /api/v1");
  }

  const url = new URL("/api/v1" + path, "https://local.invalid");
  if (!url.pathname.startsWith("/api/v1/"))
    throw new TypeError("API 路径超出 /api/v1");

  const { json, account, headers: inputHeaders, signal, ...init } = options;
  const headers = new Headers(inputHeaders);
  headers.set("Accept", "application/json");
  const requestId = headers.get("X-Request-Id") ?? browserUuid();
  headers.set("X-Request-Id", requestId);
  if (account) {
    headers.set("X-Account-Id", account.accountId);
    headers.set("X-Session-Revision", String(account.revision));
  }

  let body = init.body;
  if (json !== undefined) {
    headers.set("Content-Type", "application/json");
    body = JSON.stringify(json);
  }

  const timeout =
    path.startsWith("/music/") || path.startsWith("/auth/attempts")
      ? AbortSignal.timeout(30_000)
      : undefined;
  const requestSignal =
    timeout && signal
      ? AbortSignal.any([timeout, signal])
      : (timeout ?? signal);
  const method = init.method ?? "GET";
  const response = await fetch(url.pathname + url.search, {
    ...init,
    body,
    headers,
    signal: requestSignal,
    credentials: "same-origin",
  }).catch((reason: unknown) => {
    if (signal?.aborted) throw reason;
    const timedOut = requestSignal?.reason?.name === "TimeoutError";
    const error = new ApiError(0, {
      code: timedOut ? "REQUEST_TIMEOUT" : "NETWORK_ERROR",
      message: timedOut
        ? "本站响应超时，请重试。"
        : "浏览器无法连接本站，请检查网络后重试。",
      requestId,
    });
    logRequestFailure(url.pathname, method, error);
    throw error;
  });
  if (!response.ok) {
    const payload: unknown = await response.json().catch(() => null);
    const error = new ApiError(
      response.status,
      isApiErrorBody(payload)
        ? payload
        : {
            code: "HTTP_ERROR",
            message: `请求失败（${response.status}）`,
            requestId: response.headers.get("X-Request-Id") ?? requestId,
          },
      Number(response.headers.get("Retry-After")) || undefined,
    );
    logRequestFailure(url.pathname, method, error);
    if (
      path !== "/session" &&
      typeof window !== "undefined" &&
      [
        "ACCOUNT_CHANGED",
        "SESSION_EXPIRED",
        "PLATFORM_REAUTH_REQUIRED",
        "PLATFORM_ACCOUNT_REQUIRED",
      ].includes(error.code)
    ) {
      window.dispatchEvent(
        new CustomEvent("lunarchant:account-error", {
          detail: { error, revision: headers.get("X-Session-Revision") },
        }),
      );
    }
    throw error;
  }

  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}
