import "server-only";

import {
  getPublicSession,
  internalRequest,
  matchBindingHeaders,
  matchSessionHeaders,
  SESSION_COOKIE,
  sessionView,
} from "./client";
import {
  accountResponse,
  invalidRequest,
  publicOrigin,
  readCookie,
  requestIdFor,
  sessionExpired,
  writeCookie,
} from "./http";
import { changeBrowserSession, issueBrowserCookie } from "./prelogin";

export function getSession(request: Request): Promise<Response> {
  return accountResponse(request, async () => {
    const response = Response.json(await getPublicSession(request));
    issueBrowserCookie(request, response);
    return response;
  });
}

async function manageSession(
  request: Request,
  path: string,
): Promise<Response> {
  return changeBrowserSession(request, async () => {
    const sessionToken = readCookie(request, SESSION_COOKIE);
    if (!sessionToken) throw sessionExpired();
    const current = await getPublicSession(request);
    if (!current.user) throw sessionExpired();
    const headers = matchBindingHeaders(request, current);
    const result = await internalRequest(path, {
      method: request.method,
      sessionToken,
      requestId: requestIdFor(request),
      headers,
    });
    return Response.json(sessionView(result));
  });
}

function checkedId(value: unknown): string {
  if (typeof value !== "string" || !/^[1-9]\d{0,18}$/.test(value))
    throw invalidRequest();
  return value;
}

export function unlinkAccount(request: Request, id: string): Promise<Response> {
  return accountResponse(request, () =>
    manageSession(request, `/session/accounts/${checkedId(id)}`),
  );
}

export function logout(request: Request): Promise<Response> {
  return accountResponse(request, () =>
    changeBrowserSession(request, async (browser) => {
      const sessionToken = readCookie(request, SESSION_COOKIE);
      if (sessionToken) {
        const current = await getPublicSession(request);
        const headers = current.user
          ? matchSessionHeaders(request, current)
          : undefined;
        await internalRequest("/session", {
          headers,
          method: "DELETE",
          sessionToken,
          requestId: requestIdFor(request),
        });
      }
      if (browser) browser.signedIn = false;
      const response = new Response(null, { status: 204 });
      writeCookie(
        response,
        publicOrigin(request),
        SESSION_COOKIE,
        "",
        "/",
        true,
      );
      return response;
    }),
  );
}
