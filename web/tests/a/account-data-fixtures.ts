import { expect, type Page } from "@playwright/test";

export async function interceptAccountData(page: Page) {
  await page.route(
    /\/api\/v1\/(?:me\/(?:playback-state|profile|settings|ui-state)|history(?:\/summary)?)(?:\?|$)/,
    async (route) => {
      if (route.request().method() !== "GET") return route.fallback();
      const { pathname } = new URL(route.request().url());
      const headers = route.request().headers();
      expect(headers["x-account-id"]).toBeTruthy();
      expect(headers["x-session-revision"]).toBeTruthy();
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
