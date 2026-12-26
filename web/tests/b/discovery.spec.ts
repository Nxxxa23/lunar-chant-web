import { expect, test, type Page } from "@playwright/test";
import type {
  ReleaseVersion,
  SessionView,
  Track,
} from "../../src/shared/contracts";
import { interceptAccountData } from "../a/account-data-fixtures";

async function useSignedInFixture(page: Page) {
  const account: NonNullable<SessionView["activeAccount"]> = {
    id: "discovery-account",
    provider: "netease",
    providerUserId: "123",
    nickname: "Discovery",
    avatarUrl: null,
    vip: false,
    authorizationStatus: "AUTHORIZED",
  };
  await page.route("**/api/v1/session", (route) =>
    route.fulfill({
      json: {
        user: { id: "1", username: "fixture_user" },
        bindingRevision: 1,
        activeAccount: account,
        accounts: [account],
        revision: 1,
      },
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

test("the full-screen player reopens from the music page without replacing the audio node", async ({
  page,
}) => {
  await useSignedInFixture(page);
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "LunarChant" })).toBeVisible();
  const audio = await page.locator("audio").elementHandle();
  const openPlayer = page.getByRole("link", { name: "打开全屏播放器" });
  const closePlayer = page.getByRole("button", { name: "退出全屏播放器" });
  await openPlayer.click();
  await expect(page).toHaveURL(/\/player$/);
  await expect(closePlayer).toBeVisible();
  expect(
    await audio?.evaluate(
      (element) => element === document.querySelector("audio"),
    ),
  ).toBe(true);
  await closePlayer.click();
  await expect(page).toHaveURL(/\/$/);

  await page.getByRole("link", { name: "音乐", exact: true }).click();
  await expect(page).toHaveURL(/\/local$/);
  await openPlayer.click();
  await expect(page).toHaveURL(/\/player$/);
  await expect(closePlayer).toBeVisible();
  await expect(
    page.getByRole("button", { name: "打开播放列表" }),
  ).toBeInViewport();
  expect(
    await audio?.evaluate(
      (element) => element === document.querySelector("audio"),
    ),
  ).toBe(true);
  await closePlayer.click();
  await expect(page).toHaveURL(/\/local$/);
});

test("recommendation playback survives account-data failure and renews an expired source before seeking", async ({
  page,
}) => {
  const now = Date.now();
  await page.clock.setFixedTime(now);
  await useSignedInFixture(page);
  const track: Track = {
    id: "netease:MTIz",
    provider: "netease",
    providerTrackKey: "123",
    title: "续播测试",
    artists: [],
    album: null,
    coverUrl: null,
    durationMs: 40_000,
    providerData: {},
  };
  await page.route("**/api/v1/me/library", (route) =>
    route.fulfill({ status: 503 }),
  );
  await page.route("**/api/v1/me/library/tracks/**", (route) =>
    route.fulfill({ status: 503 }),
  );
  for (const path of ["playback-state", "ui-state"]) {
    await page.route("**/api/v1/me/" + path, (route) =>
      route.request().method() === "GET"
        ? route.fallback()
        : route.fulfill({ json: { version: 1, data: null } }),
    );
  }
  await page.route("**/api/v1/history/events/**", (route) =>
    route.fulfill({ status: 204 }),
  );
  await page.route("**/api/v1/music/tracks/**/lyrics", (route) =>
    route.fulfill({ json: { lines: [] } }),
  );
  await page.route("**/api/v1/music/recommendations", (route) =>
    route.fulfill({
      json: { sections: [{ key: "treasure", items: [track] }] },
    }),
  );
  let sources = 0;
  await page.route("**/api/v1/music/tracks/**/source", (route) =>
    route.fulfill({
      json: {
        mediaUrl: `/api/v1/media/audio/fixture-${++sources}`,
        expiresAt: new Date(now + sources * 120_000).toISOString(),
        durationMs: 40_000,
      },
    }),
  );
  const samples = 8_000 * 40;
  const wav = Buffer.alloc(44 + samples * 2);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8_000, 24);
  wav.writeUInt32LE(16_000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(samples * 2, 40);
  await page.route("**/api/v1/media/audio/**", (route) => {
    const range = /^bytes=(\d+)-(\d*)$/.exec(
      route.request().headers()["range"] ?? "",
    );
    if (!range)
      return route.fulfill({
        contentType: "audio/wav",
        headers: { "Accept-Ranges": "bytes" },
        body: wav,
      });
    const start = Number(range[1]);
    const end = range[2]
      ? Math.min(Number(range[2]), wav.length - 1)
      : wav.length - 1;
    return route.fulfill({
      status: 206,
      contentType: "audio/wav",
      headers: {
        "Accept-Ranges": "bytes",
        "Content-Range": `bytes ${start}-${end}/${wav.length}`,
      },
      body: wav.subarray(start, end + 1),
    });
  });

  await page.goto("/");
  await page.getByRole("button", { name: "Play track", exact: true }).click();
  const audio = page.locator("audio");
  await expect
    .poll(() =>
      audio.evaluate((node) => (node as HTMLAudioElement).currentTime),
    )
    .toBeGreaterThan(0.1);
  await expect(page.getByText("当前歌曲写入本站曲库失败。")).toBeVisible();
  expect(sources).toBe(1);

  await page.getByRole("link", { name: "打开全屏播放器" }).click();
  const progress = page.getByRole("button", { name: "拖动播放进度" });
  await expect(progress).toBeVisible();
  await audio.evaluate((node) =>
    Object.defineProperty(node, "buffered", { get: () => ({ length: 0 }) }),
  );
  await page.clock.setFixedTime(now + 121_000);
  const bounds = await progress.boundingBox();
  if (!bounds) throw new Error("Playback slider is missing");
  await page.mouse.click(
    bounds.x + bounds.width * 0.67,
    bounds.y + bounds.height / 2,
  );
  await expect.poll(() => sources).toBe(2);
  await expect
    .poll(() =>
      audio.evaluate((node) => {
        const media = node as HTMLAudioElement;
        return media.paused ? 0 : media.currentTime;
      }),
    )
    .toBeGreaterThan(20);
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
