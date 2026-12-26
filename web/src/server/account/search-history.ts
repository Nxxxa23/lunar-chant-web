import "server-only";

import type { SearchHistory } from "@/shared/contracts";
import { internalRequest, requireSiteSession } from "./client";
import { accountResponse, invalidRequest, jsonObject } from "./http";

function keyword(value: unknown) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > 100)
    throw invalidRequest();
  return value.trim();
}

export function searchHistory(request: Request) {
  return accountResponse(request, async () => {
    const account = await requireSiteSession(request);
    const method = request.method;
    const params = new URL(request.url).searchParams;
    let path = "/me/search-history";
    if (method === "DELETE" && params.size) {
      if (params.size !== 1 || !params.has("q")) throw invalidRequest();
      path += "?" + new URLSearchParams({ q: keyword(params.get("q")) });
    }
    const result = await internalRequest<SearchHistory>(path, {
      method,
      account,
      sessionToken: account.sessionToken,
      requestId: account.requestId,
      json:
        method === "POST"
          ? { q: keyword((await jsonObject(request)).q) }
          : undefined,
    });
    return Response.json(result);
  });
}
