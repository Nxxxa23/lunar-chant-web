
import "server-only";

import { getPublicSession, internalRequest, SESSION_COOKIE, sessionView } from "./client";
import { AccountHttpError, accountResponse, invalidRequest, jsonObject, publicOrigin, readCookie, requestIdFor, writeCookie } from "./http";
import { changeBrowserSession, issueBrowserCookie, newToken } from "./prelogin";

const REMEMBER_ME_MAX_AGE = 30 * 24 * 60 * 60;

export function authenticate(request: Request, mode: "register" | "login"): Promise<Response> {
  return accountResponse(request, async () => {
    const { username, password, rememberMe } = await jsonObject(request);
    if (typeof username !== "string" || typeof password !== "string") throw invalidRequest();
    if (mode === "login" && rememberMe !== undefined && typeof rememberMe !== "boolean") {
      throw invalidRequest();
    }
    const maxAge = mode === "login" && rememberMe === true ? REMEMBER_ME_MAX_AGE : undefined;
    return changeBrowserSession(request, async (browser) => {
      const requestId = requestIdFor(request);
      const current = await getPublicSession(request);
      if (current.user || browser?.signedIn) {
        throw new AccountHttpError(409, "ALREADY_SIGNED_IN", "当前浏览器已登录");
      }
      const token = newToken();
      const result = sessionView(await internalRequest(`/auth/${mode}`, {
        method: "POST",
        sessionToken: readCookie(request, SESSION_COOKIE),
        headers: { "X-New-Session-Token": token },
        requestId,
        json: { username, password },
      }));
      if (browser) browser.signedIn = true;
      const response = Response.json(result, { status: mode === "register" ? 201 : 200 });
      writeCookie(response, publicOrigin(request), SESSION_COOKIE, token, "/", maxAge);
      issueBrowserCookie(request, response);
      return response;
    }, true);
  });
}
