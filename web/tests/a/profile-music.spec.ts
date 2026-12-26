import { expect, test, type Page } from "@playwright/test";
import { interceptAccountData } from "./account-data-fixtures";
import type {
  AccountSummary,
  HistorySummary,
  PlaybackStateData,
  Track,
} from "@/shared/contracts";

test.use({ timezoneId: "America/Los_Angeles" });

const netease: AccountSummary = {
  id: "515",
  provider: "netease",
  providerUserId: "14",
  nickname: "网易云账号",
  avatarUrl: null,
  vip: true,
  authorizationStatus: "AUTHORIZED",
};
const kugou: AccountSummary = {
  ...netease,
  id: "516",
  provider: "kugou",
  nickname: "酷狗账号",
  avatarUrl: "/fixtures/platform.png",
};
const pixel = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aAsUAAAAASUVORK5CYII=",
  "base64",
);

function song(index: number): Track {
  const key = String(index);
  return {
    id: "netease:" + Buffer.from(key).toString("base64url"),
    provider: "netease",
    providerTrackKey: key,
    title: `曲目 ${index}`,
    artists: [`艺人 ${index}`],
    album: `专辑 ${index}`,
    coverUrl: null,
    durationMs: 180_000,
    providerData: {},
  };
}

function heatmap() {
  return Array.from({ length: 371 }, (_, index) => ({
    date: new Date(Date.UTC(2025, 10, 2 + index)).toISOString().slice(0, 10),
    count: [0, 1, 2, 4, 5][index] ?? 0,
  }));
}

async function interceptAccount(
  page: Page,
  account: AccountSummary,
  recent: Track[],
  library: Track[],
) {
  const state = {
    favorites: [] as string[],
    historyReads: 0,
    failHistory: false,
  };
  await interceptAccountData(page);
  await page.route(
    /\/api\/v1\/(?:session|favorites|me\/library|playlists|history)(?:\?|$)/,
    async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith("/session")) {
        return route.fulfill({
          json: {
            user: { id: "1", username: "fixture_user" },
            bindingRevision: 1,
            activeAccount: account,
            accounts: [account],
            revision: 6,
          },
        });
      }
      expect(route.request().headers()["x-account-id"]).toBe(account.id);
      expect(route.request().headers()["x-session-revision"]).toBe("6");
      if (url.pathname.endsWith("/favorites"))
        return route.fulfill({ json: { trackIds: state.favorites } });
      if (url.pathname.endsWith("/library"))
        return route.fulfill({ json: { items: library } });
      if (url.pathname.endsWith("/playlists"))
        return route.fulfill({ json: { items: [] } });
      state.historyReads++;
      expect(url.searchParams.get("limit")).toBe("500");
      if (state.failHistory) {
        return route.fulfill({
          status: 503,
          json: {
            code: "SERVICE_UNAVAILABLE",
            message: "暂时无法读取播放记录",
            requestId: "fixture",
          },
        });
      }
      return route.fulfill({
        json: {
          items: recent.map((track) => ({
            track,
            playedAt: "2026-11-07T01:05:00Z",
          })),
          nextCursor: null,
        },
      });
    },
  );
  return state;
}

async function interceptPlayback(page: Page, track: Track) {
  await page.route("**/api/v1/music/tracks/*/source", (route) => {
    expect(route.request().postDataJSON()).toEqual({ track });
    return route.fulfill({
      json: {
        url: "/api/v1/media/fixture",
        durationMs: track.durationMs,
        expiresAt: "2099-01-01T00:00:00Z",
      },
    });
  });
  await page.route("**/api/v1/me/library/tracks/*", (route) =>
    route.fulfill({ json: track }),
  );
  await page.route("**/api/v1/me/playback-state", (route) =>
    route.fulfill({ json: { version: 1, data: null } }),
  );
}

async function playbackQueue(page: Page, trigger: () => Promise<void>) {
  const request = page.waitForRequest(
    (candidate) =>
      candidate.url().endsWith("/me/playback-state") &&
      candidate.method() === "PUT",
  );
  await trigger();
  return ((await request).postDataJSON() as { data: PlaybackStateData }).data;
}

test("music filters the full recent history, restores the shared heart and plays the recent queue", async ({
  page,
}) => {
  const recent = Array.from({ length: 104 }, (_, index) => song(index + 1));
  const target = recent.at(-1)!;
  const state = await interceptAccount(page, netease, recent, [song(999)]);
  await interceptPlayback(page, target);
  state.favorites = [target.id];
  await page.route("**/api/v1/favorites/*", async (route) => {
    expect(route.request().method()).toBe("PUT");
    expect(route.request().postDataJSON()).toEqual({
      track: target,
      present: false,
    });
    state.favorites = [];
    await route.fulfill({ json: { trackId: target.id, present: false } });
  });

  await page.goto("/local");
  const play = page.getByRole("button", { name: "Play track", exact: true });
  const filter = page.getByPlaceholder("筛选歌曲");
  await expect(page.getByText("104 首歌曲")).toBeVisible();
  await expect(play).toHaveCount(100);
  await expect(page.getByText(target.title, { exact: true })).toHaveCount(0);
  for (const keyword of [target.title, target.artists[0], target.album!]) {
    await filter.fill(` ${keyword} `);
    await expect(play).toHaveCount(1);
  }
  await page.getByRole("button", { name: "取消收藏", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "收藏歌曲", exact: true }),
  ).toBeVisible();
  const playback = await playbackQueue(page, () => play.click());
  expect(playback.currentTrack?.id).toBe(target.id);
  expect(playback.queue.map(({ id }) => id)).toEqual(
    recent.map(({ id }) => id),
  );
  await expect(page.locator(".music-row-selected-jelly")).toHaveCount(1);
  await filter.fill("没有这首歌");
  await expect(
    page.getByText("没有匹配的歌曲，换个关键词试试。"),
  ).toBeVisible();
});

test("music distinguishes a failed history read from an empty account and retries", async ({
  page,
}) => {
  const state = await interceptAccount(page, netease, [], [song(1000)]);
  state.failHistory = true;
  await page.goto("/local");
  await expect(
    page.getByRole("alert").filter({ hasText: "暂时无法读取播放记录" }),
  ).toBeVisible();
  await expect(page.getByText("还没有播放记录")).toHaveCount(0);
  state.failHistory = false;
  await page.getByRole("button", { name: "重试", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "还没有播放记录" }),
  ).toBeVisible();
  expect(state.historyReads).toBeGreaterThanOrEqual(2);
});

test("profile keeps ranking and recent history independent and uses the account library queue", async ({
  page,
}) => {
  const ranked = Array.from({ length: 20 }, (_, index) => song(index + 1));
  const recent = Array.from({ length: 20 }, (_, index) => song(index + 21));
  const library = [...ranked, ...recent, song(888)].reverse();
  const target = ranked.at(-1)!;
  const summary: HistorySummary = {
    listenedMs: 3_732_000,
    playCount: 210,
    topTracks: ranked.map((track, index) => ({
      track,
      playCount: 20 - index,
      listenedMs: (20 - index) * 12_000,
    })),
    days: heatmap(),
  };
  await interceptAccount(page, netease, recent, library);
  await interceptPlayback(page, target);
  await page.route("**/api/v1/history/summary?*", (route) => {
    const tz = new URL(route.request().url()).searchParams.get("tz");
    expect(tz).toBe("America/Los_Angeles");
    return route.fulfill({ json: summary });
  });
  await page.route("**/api/v1/me/profile", (route) =>
    route.fulfill({
      json: {
        accountId: netease.id,
        nickname: netease.nickname,
        avatarUrl: null,
        avatarAssetId: null,
      },
    }),
  );

  await page.goto("/profile");
  await expect(page.getByPlaceholder("输入昵称")).toHaveValue(netease.nickname);
  await expect(page.getByLabel("更换头像")).toHaveCount(0);
  await expect(page.getByText("1 小时 2 分钟")).toBeVisible();
  await expect(page.getByText("210 次", { exact: true })).toBeVisible();
  await expect(page.getByTitle("2025-11-06: 5 次")).toHaveCSS(
    "background-color",
    "rgb(33, 110, 57)",
  );
  await expect(page.locator("span[title$=' 次']")).toHaveCount(371);
  const date = page.getByTitle("2025-11-02: 0 次");
  expect(
    await date.evaluate((element) =>
      Array.from(element.parentElement!.children).indexOf(element),
    ),
  ).toBe(6);

  const rank = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "听歌次数排行" }) })
    .filter({ has: page.getByRole("textbox", { name: "筛选听歌次数排行" }) })
    .last();
  const history = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "最近听歌记录" }) })
    .filter({ has: page.getByRole("textbox", { name: "筛选最近听歌记录" }) })
    .last();
  const play = (list: ReturnType<Page["locator"]>) =>
    list.getByRole("button", { name: "Play track", exact: true });
  await expect(play(rank)).toHaveCount(18);
  await expect(play(history)).toHaveCount(18);
  await expect(rank.getByText(recent[0].title, { exact: true })).toHaveCount(0);
  await expect(history.getByText(ranked[0].title, { exact: true })).toHaveCount(
    0,
  );
  await page
    .getByRole("textbox", { name: "筛选最近听歌记录" })
    .fill(recent[19].album!);
  await expect(
    history.getByText(recent[19].title, { exact: true }),
  ).toBeVisible();
  await expect(history.getByText("11-06 17:05")).toBeVisible();
  await page
    .getByRole("textbox", { name: "筛选听歌次数排行" })
    .fill(target.artists[0]);
  await expect(play(rank)).toHaveCount(1);
  const playback = await playbackQueue(page, () => play(rank).click());
  expect(playback.currentTrack?.id).toBe(target.id);
  expect(playback.queue.map(({ id }) => id)).toEqual(
    library.map(({ id }) => id),
  );
  await page.getByRole("link", { name: "切换账号" }).click();
  await expect(page).toHaveURL(/\/profile#music-accounts$/);
  await expect(
    page.getByRole("heading", { name: "账号与音乐平台" }),
  ).toBeInViewport();
  await expect(play(rank)).toHaveCount(1);
});

test("the avatar and nickname open one profile and the navigation highlight only fades", async ({
  page,
}) => {
  await interceptAccount(page, kugou, [], []);
  await page.route("**/fixtures/platform.png", (route) =>
    route.fulfill({ body: pixel, contentType: "image/png" }),
  );
  await page.goto("/local");
  const header = page.getByRole("banner");
  const profile = header.getByRole("link", { name: "打开个人主页" });
  const navigation = header.getByRole("navigation");
  const highlight = navigation.locator("span[aria-hidden]");
  const favorites = navigation.getByRole("link", { name: "收藏" });

  await expect(highlight).toHaveCSS("transform", "matrix(1, 0, 0, 1, 144, 0)");
  await profile.getByAltText("个人头像").click();
  await expect(page).toHaveURL(/\/profile$/);
  await expect(page.getByRole("heading", { name: "个人主页" })).toBeVisible();
  await expect(
    page.getByRole("region", { name: "账号与音乐平台" }),
  ).toBeVisible();
  await expect(highlight).toHaveCSS("transform", "matrix(1, 0, 0, 1, 144, 0)");
  await expect(highlight).toHaveCSS("transition-property", "opacity");
  await expect(highlight).toHaveCSS("opacity", "0");

  await favorites.click();
  await expect(page).toHaveURL(/\/favorites$/);
  await expect(highlight).toHaveCSS("transform", "matrix(1, 0, 0, 1, 72, 0)");
  await expect(highlight).toHaveCSS("transition-property", "opacity");
  await expect(highlight).toHaveCSS("opacity", "1");
  await profile.getByText(kugou.nickname, { exact: true }).click();
  await expect(page).toHaveURL(/\/profile$/);
  await expect(highlight).toHaveCSS("transform", "matrix(1, 0, 0, 1, 72, 0)");
});

test("Kugou avatar changes only when both upload and profile write succeed", async ({
  page,
}) => {
  await interceptAccount(page, kugou, [], []);
  await page.route("**/api/v1/history/summary?*", (route) =>
    route.fulfill({
      json: { listenedMs: 0, playCount: 0, topTracks: [], days: heatmap() },
    }),
  );
  await page.route("**/fixtures/platform.png", (route) =>
    route.fulfill({ body: pixel, contentType: "image/png" }),
  );
  let nickname = kugou.nickname;
  let avatarAssetId: string | null = null;
  let uploads = 0;
  let writes = 0;
  let releaseWrite!: () => void;
  const heldWrite = new Promise<void>((resolve) => {
    releaseWrite = resolve;
  });
  await page.route("**/api/v1/me/assets/*", async (route) => {
    if (route.request().method() === "GET")
      return route.fulfill({ body: pixel, contentType: "image/png" });
    expect(route.request().headers()["content-type"]).toContain(
      "multipart/form-data; boundary=",
    );
    expect(route.request().postData()).toContain(
      'name="file"; filename="avatar.png"',
    );
    expect(route.request().headers()["x-account-id"]).toBe(kugou.id);
    const assetId = String(++uploads);
    return route.fulfill({
      status: 201,
      json: { assetId, kind: "avatar", url: `/api/v1/me/assets/${assetId}` },
    });
  });
  await page.route("**/api/v1/me/profile", async (route) => {
    if (route.request().method() === "PATCH") {
      expect(route.request().headers()["x-session-revision"]).toBe("6");
      const patch = route.request().postDataJSON();
      if (patch.avatarAssetId) {
        if (++writes === 1) {
          await heldWrite;
          avatarAssetId = patch.avatarAssetId;
        } else {
          return route.fulfill({
            status: 503,
            json: {
              code: "SERVICE_UNAVAILABLE",
              message: "资料写入失败",
              requestId: "fixture",
            },
          });
        }
      } else {
        expect(patch).toEqual({ nickname: "新昵称" });
        nickname = patch.nickname;
      }
    }
    return route.fulfill({
      json: {
        accountId: kugou.id,
        nickname,
        avatarAssetId,
        avatarUrl: avatarAssetId
          ? `/api/v1/me/assets/${avatarAssetId}`
          : kugou.avatarUrl,
      },
    });
  });

  await page.goto("/profile");
  const nicknameInput = page.getByPlaceholder("输入昵称");
  await nicknameInput.fill(" 新昵称 ");
  await nicknameInput.press("Enter");
  await expect(nicknameInput).toHaveValue("新昵称");
  const avatar = page
    .getByRole("complementary")
    .getByAltText("个人头像", { exact: true });
  const topAvatar = page
    .getByRole("link", { name: "打开个人主页" })
    .getByAltText("个人头像");
  const input = page.getByLabel("更换头像", { exact: true });
  const file = { name: "avatar.png", mimeType: "image/png", buffer: pixel };
  await input.setInputFiles(file);
  try {
    await expect.poll(() => writes).toBe(1);
    await expect(avatar).toHaveAttribute("src", kugou.avatarUrl!);
    await expect(input).toBeDisabled();
  } finally {
    releaseWrite();
  }
  await expect(avatar).toHaveAttribute("src", "/api/v1/me/assets/1");
  await expect(topAvatar).toHaveAttribute("src", "/api/v1/me/assets/1");
  await expect(input).toBeEnabled();
  await input.setInputFiles(file);
  await expect(
    page.getByRole("alert").filter({ hasText: "资料写入失败" }),
  ).toBeVisible();
  await expect(avatar).toHaveAttribute("src", "/api/v1/me/assets/1");
  expect(uploads).toBe(2);
  await page.reload();
  await expect(nicknameInput).toHaveValue("新昵称");
  await expect(avatar).toHaveAttribute("src", "/api/v1/me/assets/1");
});
