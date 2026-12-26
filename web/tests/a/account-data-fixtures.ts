import { expect, type Page } from "@playwright/test";
import type { UiStateData, Versioned } from "@/shared/contracts";

export async function interceptAccountData(page: Page) {
  let uiState: Versioned<UiStateData> = { version: 0, data: null };
  await page.route(
    /\/api\/v1\/(?:me\/(?:playback-state|profile|settings|ui-state)|history(?:\/summary)?)(?:\?|$)/,
    async (route) => {
      const request = route.request();
      const method = request.method();
      const { pathname } = new URL(request.url());
      const isUiState = pathname.endsWith("/ui-state");
      if (method !== "GET" && !(isUiState && method === "PUT"))
        return route.fallback();
      const headers = request.headers();
      expect(headers["x-account-id"]).toBeTruthy();
      expect(headers["x-session-revision"]).toBeTruthy();
      if (isUiState) {
        if (method === "PUT") {
          const { data } = request.postDataJSON() as { data: UiStateData };
          uiState = { version: uiState.version + 1, data };
        }
        return route.fulfill({ json: uiState });
      }
      if (pathname.endsWith("/profile")) {
        return route.fulfill({
          json: {
            accountId: headers["x-account-id"],
            nickname: null,
            avatarUrl: null,
            avatarAssetId: null,
          },
        });
      }
      if (pathname.endsWith("/summary")) {
        return route.fulfill({
          json: { listenedMs: 0, playCount: 0, topTracks: [], days: [] },
        });
      }
      if (pathname.endsWith("/history")) {
        return route.fulfill({ json: { items: [], nextCursor: null } });
      }
      return route.fulfill({ json: { version: 0, data: null } });
    },
  );
}
