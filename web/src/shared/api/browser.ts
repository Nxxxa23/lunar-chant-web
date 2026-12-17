import type { AccountContext, ApiErrorBody } from "@/shared/contracts";

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly body: ApiErrorBody,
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

  const { json, account, headers: inputHeaders, ...init } = options;
  const headers = new Headers(inputHeaders);
  headers.set("Accept", "application/json");
  if (account) {
    headers.set("X-Account-Id", account.accountId);
    headers.set("X-Session-Revision", String(account.revision));
  }

  let body = init.body;
  if (json !== undefined) {
    headers.set("Content-Type", "application/json");
    body = JSON.stringify(json);
  }

  const response = await fetch(url.pathname + url.search, {
    ...init,
    body,
    headers,
    credentials: "same-origin",
  });
  if (!response.ok) {
    const payload: unknown = await response.json().catch(() => null);
    throw new ApiError(
      response.status,
      isApiErrorBody(payload)
        ? payload
        : {
            code: "HTTP_ERROR",
            message: `请求失败（${response.status}）`,
            requestId: response.headers.get("X-Request-Id") ?? "",
          },
    );
  }

  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}
