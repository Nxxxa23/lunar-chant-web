import { expect, test, type Page } from "@playwright/test";
import type { ReleaseVersion, SessionView } from "../../src/shared/contracts";
import { interceptAccountData } from "../a/account-data-fixtures";

async function useSignedInFixture(page: Page) {
  const account: NonNullable<SessionView["activeAccount"]> = {
    id: "discovery-account",
    provider: "netease",
    providerUserId: "123",
    nickname: "Discovery",
    avatarUrl: null,
    vip: false,
  };
  await page.route("**/api/v1/session", (route) =>
    route.fulfill({
      json: { activeAccount: account, accounts: [account], revision: 1 },
    }),
  );
  await interceptAccountData(page);
  await page.route(/\/api\/v1\/(?:playlists|me\/library)(?:\?|$)/, (route) =>
    route.fulfill({ json: { items: [] } }),
  );
  await page.route("**/api/v1/favorites", (route) =>
    route.fulfill({ json: { trackIds: [] } }),
  );
  await page.route("**/api/v1/music/recommendations**", (route) =>
    route.fulfill({ json: { sections: [] } }),
  );
}

test("homepage keeps the same audio node when opening and closing the full-screen player", async ({
  page,
}) => {
  await useSignedInFixture(page);
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "LunarChant" })).toBeVisible();
  const audio = await page.locator("audio").elementHandle();
  await page.getByRole("link", { name: "打开全屏播放器" }).click();
  await expect(page).toHaveURL(/\/player$/);
  await expect(
    page.getByRole("button", { name: "退出全屏播放器" }),
  ).toBeVisible();
  expect(
    await audio?.evaluate(
      (element) => element === document.querySelector("audio"),
    ),
  ).toBe(true);
  await page.getByRole("button", { name: "退出全屏播放器" }).click();
  await expect(page).toHaveURL(/\/$/);
});

test("the public version endpoint uses the rendered build and prompts for a newer build", async ({
  page,
  request,
}) => {
  await useSignedInFixture(page);
  const response = await request.get("/api/v1/app/version");
  expect(response.ok()).toBe(true);
  expect(response.headers()["cache-control"]).toBe("no-store");
  const release = (await response.json()) as ReleaseVersion;
  await page.route("**/api/v1/app/version", (route) =>
    route.fulfill({ json: { ...release, buildId: release.buildId + "-new" } }),
  );
  await page.goto("/");
  await expect(
    page.locator('meta[name="lunarchant-build-id"]'),
  ).toHaveAttribute("content", release.buildId);
  await expect(
    page.getByRole("button", { name: "刷新到新版本" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "最小化更新提示" }).click();
  await page.getByRole("button", { name: "展开更新提示" }).click();
  await expect(
    page.getByRole("button", { name: "刷新到新版本" }),
  ).toBeVisible();
});

test("signed-in account can search and close and reopen the result panel", async ({
  baseURL,
  browser,
}) => {
  const storageState = process.env.PLAYWRIGHT_ACCOUNT_STATE;
  test.skip(
    !storageState,
    "Requires a merged server and an authenticated test account",
  );
  const context = await browser.newContext({ storageState, baseURL });
  try {
    const page = await context.newPage();
    const accountReady = page.waitForRequest((request) =>
      request.url().includes("/api/v1/music/recommendations"),
    );
    await page.goto("/");
    await accountReady;
    const banner = page.getByRole("banner");
    const search = banner.getByRole("searchbox", { name: "搜索音乐" });
    const playResult = banner.getByRole("button", { name: "播放歌曲" }).first();
    const response = page.waitForResponse((result) =>
      result.url().includes("/api/v1/music/search?"),
    );
    await search.fill(process.env.PLAYWRIGHT_SEARCH_QUERY ?? "音乐");
    expect((await response).ok()).toBe(true);
    await expect(playResult).toBeVisible();
    await page.getByRole("heading", { name: "LunarChant" }).click();
    await expect(playResult).toHaveCount(0);
    await search.focus();
    await expect(playResult).toBeVisible();
  } finally {
    await context.close();
  }
});
