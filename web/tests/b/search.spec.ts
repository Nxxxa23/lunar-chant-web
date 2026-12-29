import { expect, test, type Page } from "@playwright/test";
import {
  interceptAccountData,
  interceptSilentAudio,
} from "../a/account-data-fixtures";
import type {
  DiscoveryProvider,
  SettingsData,
  Track,
  Versioned,
} from "@/shared/contracts";

const fixtureProviderLabels: Record<DiscoveryProvider, string> = {
  netease: "网易",
  kugou: "酷狗",
  qq: "QQ",
};

function song(provider: DiscoveryProvider, id: number): Track {
  const key = provider === "qq" ? "QqSong" + id : String(id);
  return {
    provider,
    id: provider + ":" + Buffer.from(key).toString("base64url"),
    providerTrackKey: key,
    title: fixtureProviderLabels[provider] + "曲目" + id,
    artists: ["演唱者"],
    album: null,
    durationMs: 120000,
    coverUrl: null,
    providerData: provider === "qq" ? { qqSongMid: key } : {},
  };
}
async function setup(page: Page, bound = false) {
  const user = { id: "1", username: "test_user", storageKey: "site-user" };
  const state = {
    history: ["晴天", "夜曲"],
    favorite: [] as Track[],
    saved: [] as Track[],
    requests: [] as string[],
  };
  await interceptAccountData(page);
  await page.route("**/api/v1/music/membership?*", (route) =>
    route.fulfill({ json: { tier: "none" } }),
  );
  await page.route("**/api/v1/session", (route) =>
    route.fulfill({
      json: {
        user,
        bindingRevision: 1,
        revision: 1,
        accounts: bound
          ? ["netease", "kugou"].map((provider) => ({
              provider,
              id: provider + "-1",
              credentialVersion: "1",
              authorizationStatus: "AUTHORIZED",
              nickname: "测试",
              vip: false,
              avatarUrl: null,
              providerUserId: "123",
            }))
          : [],
      },
    }),
  );
  await page.route("**/api/v1/me/search-history**", (route) => {
    const req = route.request();
    if (req.method() === "POST") {
      const { q } = req.postDataJSON();
      state.history = [q, ...state.history.filter((item) => item !== q)];
    }
    if (req.method() === "DELETE") {
      const q = new URL(req.url()).searchParams.get("q");
      state.history = q ? state.history.filter((item) => item !== q) : [];
    }
    return route.fulfill({ json: { items: state.history } });
  });
  await page.route("**/api/v1/playlists", (route) =>
    route.fulfill({
      json: { items: [{ id: "1", title: "通勤", members: [] }] },
    }),
  );
  await page.route("**/api/v1/playlists/1/members", (route) => {
    state.saved.push(route.request().postDataJSON().track);
    return route.fulfill({
      json: {
        id: "1",
        title: "通勤",
        members: state.saved.map((track, index) => ({
          track,
          memberId: String(index + 1),
        })),
      },
    });
  });
  await page.route("**/api/v1/favorites", (route) =>
    route.fulfill({
      json: {
        items: state.favorite,
        trackIds: state.favorite.map((t) => t.id),
      },
    }),
  );
  await page.route("**/api/v1/favorites/*", (route) => {
    const { present, track } = route.request().postDataJSON();
    state.favorite = present ? [track] : [];
    return route.fulfill({ json: { present, trackId: track.id } });
  });
  await page.route("**/api/v1/music/recommendations?*", (route) => {
    const provider = new URL(route.request().url()).searchParams.get(
      "provider",
    ) as DiscoveryProvider;
    state.requests.push(provider);
    expect(route.request().headers()["x-platform-account-id"]).toBe(
      provider + "-1",
    );
    return route.fulfill({
      json: {
        sections: [
          { key: "vip", items: [song(provider, 1), song(provider, 2)] },
        ],
      },
    });
  });
  return state;
}

test("VIP badges and playback reasons stay distinct on search and in the queue", async ({
  page,
}, info) => {
  await setup(page, true);
  await interceptSilentAudio(page);
  await page.route("**/api/v1/history/events/**", (route) =>
    route.fulfill({ status: 204 }),
  );
  let settings: Versioned<SettingsData> = { version: 0, data: null };
  await page.route("**/api/v1/me/settings", (route) => {
    if (route.request().method() !== "GET") {
      const input = route.request().postDataJSON() as Versioned<SettingsData>;
      settings = { version: input.version + 1, data: input.data };
    }
    return route.fulfill({ json: settings });
  });
  const free = song("netease", 1);
  const vip: Track = {
    ...song("netease", 2),
    title: "需要会员的歌曲名称".repeat(6),
    providerData: { playbackRequirement: "vip" },
  };
  const unavailable = song("netease", 3);
  const memberMessage =
    "这首歌需要网易云VIP，当前账号没有这首歌的会员播放权限。";
  const unavailableMessage = "网易云暂未提供这首歌的可播放音源。";
  await page.route("**/api/v1/music/search?*", (route) =>
    route.fulfill({
      json: { items: [free, vip, unavailable], nextCursor: null },
    }),
  );
  await page.route("**/api/v1/music/tracks/**/lyrics", (route) =>
    route.fulfill({ json: { lines: [] } }),
  );
  await page.route("**/api/v1/music/tracks/**/source", (route) => {
    const { track } = route.request().postDataJSON();
    if (track.id === free.id) {
      return route.fulfill({
        json: {
          mediaUrl: "/api/v1/media/audio/available",
          durationMs: 40000,
          expiresAt: new Date(Date.now() + 120000).toISOString(),
        },
      });
    }
    const requiresVip = track.id === vip.id;
    return route.fulfill({
      status: requiresVip ? 403 : 404,
      json: {
        code: requiresVip ? "TRACK_VIP_REQUIRED" : "SOURCE_NOT_FOUND",
        message: requiresVip ? memberMessage : unavailableMessage,
        requestId: "fixture",
      },
    });
  });

  await page.setViewportSize({ width: 390, height: 844 });
  const searchUrl = "/search?provider=netease&q=" + encodeURIComponent("曲目");
  const main = page.getByRole("main");
  const badge = main.getByTitle("完整播放需VIP");
  const play = main.getByRole("button", { name: "播放歌曲", exact: true });
  const theme = page.locator("[data-theme]");
  for (const [label, mode] of [
    ["夜间", "night"],
    ["白天", "day"],
  ]) {
    await page.goto("/settings");
    const themeButton = page.getByRole("button", { name: label, exact: true });
    await expect(themeButton).toBeEnabled();
    await themeButton.press("Enter");
    await expect(theme).toHaveAttribute("data-theme", mode);
    if (mode === "day") {
      await expect.poll(() => settings.data?.appearance.themeMode).toBe("day");
    }
    await page.goto(searchUrl);
    await expect(theme).toHaveAttribute("data-theme", mode);
    await expect(badge).toHaveText("VIP");
    const badgeBox = await badge.boundingBox();
    const playBox = await play.nth(1).boundingBox();
    expect(badgeBox).not.toBeNull();
    expect(playBox).not.toBeNull();
    expect(badgeBox!.x + badgeBox!.width).toBeLessThan(playBox!.x);
    await page.screenshot({
      animations: "disabled",
      path: info.outputPath("vip-" + mode + ".png"),
    });
  }

  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(badge).toBeVisible();
  await page.screenshot({
    animations: "disabled",
    path: info.outputPath("vip-desktop.png"),
  });
  await page.setViewportSize({ width: 390, height: 844 });

  const notices = page.getByRole("region", { name: "操作提示" });
  await play.nth(1).click();
  await expect(notices.getByRole("alert")).toContainText(memberMessage);
  await expect(notices.getByRole("button", { name: /重试/ })).toHaveCount(0);
  await notices.getByRole("button", { name: "关闭提示" }).click();
  await play.nth(2).click();
  await expect(notices.getByText(unavailableMessage)).toBeVisible();
  await expect(
    notices.getByRole("button", { name: "重试", exact: true }),
  ).toBeVisible();
  await notices
    .getByRole("alert")
    .filter({ hasText: unavailableMessage })
    .getByRole("button", { name: "关闭提示" })
    .click();

  await play.first().click();
  await expect
    .poll(() =>
      page.locator("audio").evaluate((element) => {
        const audio = element as HTMLAudioElement;
        return {
          src: audio.getAttribute("src"),
          paused: audio.paused,
        };
      }),
    )
    .toEqual({ src: "/api/v1/media/audio/available", paused: false });
  const fullScreen = page.getByRole("link", { name: "打开全屏播放器" });
  await fullScreen.focus();
  await fullScreen.press("Enter");
  await expect(page).toHaveURL(/\/player$/);
  await expect(page.locator("[inert] main h2")).toHaveText("曲目");
  await expect(page.locator("[inert] main")).toContainText(vip.title);
  await page.getByRole("button", { name: "下一首" }).click();
  await expect(notices.getByText(memberMessage)).toBeVisible();
  await expect(notices.getByRole("button", { name: /重试/ })).toHaveCount(0);
  await page.getByRole("button", { name: "打开播放列表" }).click();
  await expect(
    page
      .getByRole("complementary", { name: "播放列表" })
      .getByTitle("完整播放需VIP"),
  ).toBeVisible();
});

test("unbound QQ search paginates, retries, deduplicates and restores URL and shared history", async ({
  page,
}, info) => {
  const state = await setup(page);
  const requests: string[] = [];
  let failures = 0;
  await page.route("**/api/v1/music/search?*", (route) => {
    const params = new URL(route.request().url()).searchParams;
    const provider = params.get("provider") as DiscoveryProvider;
    expect(params.get("limit")).toBe("20");
    expect(params.get("q")).toBe("周杰伦");
    const cursor = params.get("cursor");
    requests.push(provider + ":" + cursor);
    if (cursor && failures++ === 0)
      return route.fulfill({
        status: 503,
        json: { code: "UPSTREAM_ERROR", message: "平台繁忙", requestId: "1" },
      });
    return route.fulfill({
      json: {
        items: cursor
          ? [song(provider, 20), song(provider, 21)]
          : Array.from({ length: 20 }, (_, i) => song(provider, i + 1)),
        nextCursor: provider === "qq" ? "page-2" : null,
      },
    });
  });
  await page.goto("/");
  const search = page.getByRole("searchbox", { name: "搜索音乐" });
  const source = page.getByRole("combobox", { name: "搜索平台" });
  const platforms = page.getByRole("listbox", { name: "搜索平台" });
  const main = page.getByRole("main");
  await search.focus();
  await page.getByRole("button", { name: "删除历史记录 晴天" }).click();
  await expect.poll(() => state.history).toEqual(["夜曲"]);
  await source.press("ArrowDown");
  await source.press("End");
  await source.press("Enter");
  await expect(source).toHaveText("QQ 音乐");
  await search.fill("周杰伦");
  await expect(page.getByText("QQ曲目1", { exact: true })).toBeVisible();
  expect(state.history).toEqual(["夜曲"]);
  await search.press("Enter");
  await expect(page).toHaveURL(/search\?provider=qq&q=/);
  await expect(main.getByText("QQ曲目1", { exact: true })).toBeVisible();
  await expect(main.getByText("QQ 音乐 · 搜索结果")).toBeVisible();
  await expect.poll(() => state.history).toEqual(["周杰伦", "夜曲"]);
  await main
    .getByRole("button", { name: "喜欢歌曲", exact: true })
    .first()
    .click();
  await main
    .getByRole("button", { name: "加入歌单", exact: true })
    .first()
    .click();
  await page.getByRole("dialog").getByRole("button", { name: /通勤/ }).click();
  await expect.poll(() => state.saved).toEqual([song("qq", 1)]);
  await expect.poll(() => state.favorite).toEqual([song("qq", 1)]);
  await main
    .getByRole("button", { name: "播放歌曲", exact: true })
    .first()
    .click();
  const notice = page.getByRole("region", { name: "操作提示" });
  await expect(notice).toContainText("QQ音乐暂未开放授权，当前无法播放");
  await expect(notice.getByRole("button", { name: "去绑定" })).toHaveCount(0);
  await main.evaluate((el) => (el.scrollTop = el.scrollHeight));
  await expect(main.getByText("平台繁忙")).toBeVisible();
  await main.getByRole("button", { name: "重试" }).click();
  await expect(main.getByText("已到末页")).toBeVisible();
  await expect(main.getByText("QQ曲目20", { exact: true })).toHaveCount(1);
  await expect(main.getByText("QQ曲目21", { exact: true })).toBeVisible();
  expect(requests).toEqual(["qq:null", "qq:page-2", "qq:page-2"]);
  await source.press("ArrowDown");
  await expect(platforms.getByRole("option", { selected: true })).toHaveText(
    "QQ 音乐",
  );
  await source.press("ArrowUp");
  await source.press("Escape");
  await expect(platforms).toBeHidden();
  await expect(source).toBeFocused();
  await expect(source).toHaveText("QQ 音乐");
  await source.press("ArrowDown");
  await source.press("ArrowUp");
  await source.press("Enter");
  await expect(main.getByText("酷狗曲目1", { exact: true })).toBeInViewport();
  await expect(main.getByText("QQ曲目1", { exact: true })).toHaveCount(0);
  await page.goBack();
  await expect(source).toHaveText("QQ 音乐");
  await expect(main.getByText("QQ曲目21", { exact: true })).toBeInViewport();
  await page.goForward();
  await expect(source).toHaveText("酷狗");
  await expect(search).toHaveValue("周杰伦");
  await page.reload();
  await expect(main.getByText("酷狗曲目1", { exact: true })).toBeVisible();
  await page.screenshot({
    animations: "disabled",
    path: info.outputPath("results.png"),
  });
  await search.fill("");
  await page.getByRole("button", { name: "周杰伦", exact: true }).click();
  await expect(search).toHaveValue("周杰伦");
  await expect(source).toHaveText("酷狗");
  await search.fill("");
  await page.getByRole("button", { name: "清空历史" }).click();
  await expect(page.getByText("暂无搜索历史")).toBeVisible();
  expect(state.history).toEqual([]);
  expect(state.requests).toEqual([]);
});

test("recommendation and search providers stay separate, carousel position survives reload", async ({
  page,
}, info) => {
  await setup(page, true);
  await page.goto("/");
  const group = page.getByRole("group", { name: "推荐平台" });
  const carousel = page.getByRole("group", { name: "每日推荐" });
  const source = page.getByRole("combobox", { name: "搜索平台" });
  await expect(carousel.getByText("网易曲目1")).toBeVisible();
  await carousel.press("ArrowRight");
  await expect(carousel.locator("[aria-current]")).toContainText("网易曲目2");
  await group.getByRole("button", { name: "酷狗" }).click();
  await expect(page.getByText("酷狗曲目1")).toBeVisible();
  await expect(source).toHaveText("网易云");
  await page.reload();
  await expect(group.getByRole("button", { name: "酷狗" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await group.getByRole("button", { name: "网易云" }).click();
  await expect(carousel.locator("[aria-current]")).toContainText("网易曲目2");
  const qqSource = group.getByRole("button", { name: "QQ 音乐", exact: true });
  const main = page.getByRole("main");
  await qqSource.press("Enter");
  await expect(main.getByText("QQ音乐推荐暂未开放授权。")).toBeVisible();
  await expect(main.getByRole("link", { name: "绑定音乐账号" })).toHaveCount(0);
  await expect(main.locator("[data-recommend-slide]")).toHaveAttribute(
    "data-recommend-slide",
    "forward",
  );
  await group.getByRole("button", { name: "酷狗" }).press("Enter");
  await expect(page.getByText("酷狗曲目1")).toBeVisible();
  await expect(main.locator("[data-recommend-slide]")).toHaveAttribute(
    "data-recommend-slide",
    "backward",
  );
  await qqSource.press("Enter");
  await expect(main.getByText("QQ音乐推荐暂未开放授权。")).toBeVisible();
  await page.reload();
  await expect(qqSource).toHaveAttribute("aria-pressed", "true");
  await expect(source).toHaveText("网易云");
  await expect(main.getByText("QQ音乐推荐暂未开放授权。")).toBeVisible();
  await group.getByRole("button", { name: "网易云" }).press("Enter");
  await expect(carousel.locator("[aria-current]")).toContainText("网易曲目2");
  await page.screenshot({
    animations: "disabled",
    path: info.outputPath("recommend.png"),
  });
});

test("rapid mobile preview switching drops stale results, writes only the chosen query", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const state = await setup(page);
  let release!: () => void;
  const hold = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/api/v1/music/search?*", async (route) => {
    const params = new URL(route.request().url()).searchParams;
    const provider = params.get("provider") as DiscoveryProvider;
    if (provider === "netease") await hold;
    return route.fulfill({
      json: {
        items: Array.from({ length: 5 }, (_, i) => song(provider, i + 1)),
        nextCursor: null,
      },
    });
  });
  await page.goto("/local");
  const source = page.getByRole("combobox", { name: "搜索平台" });
  const platforms = page.getByRole("listbox", { name: "搜索平台" });
  const search = page.getByRole("searchbox", { name: "搜索音乐" });
  const start = page.waitForRequest(/music\/search.*provider=netease/);
  await search.fill("歌手");
  await start;
  await source.click();
  await expect(platforms).toBeInViewport();
  await expect(
    page.getByRole("status").filter({ hasText: "搜索中…" }),
  ).toBeHidden();
  await page.screenshot({
    animations: "disabled",
    path: info.outputPath("mobile-platforms.png"),
  });
  await platforms.getByRole("option", { name: "酷狗" }).click();
  await expect(platforms).toBeHidden();
  const banner = page.getByRole("banner");
  await expect(banner.getByText("酷狗曲目1")).toBeInViewport();
  release();
  await page.screenshot({
    animations: "disabled",
    path: info.outputPath("mobile-preview.png"),
  });
  await expect(banner.getByText("网易曲目1")).toHaveCount(0);
  const add = banner
    .getByRole("button", { name: "加入歌单", exact: true })
    .first();
  await add.press("Enter");
  const name = page.getByRole("dialog").getByLabel("新歌单名称");
  await expect(name).toBeVisible();
  expect((await name.boundingBox())?.width).toBeGreaterThan(200);
  await page.keyboard.press("Escape");
  await expect(add).toBeFocused();
  await banner
    .getByRole("button", { name: "播放歌曲", exact: true })
    .first()
    .click();
  await expect(
    banner.getByRole("button", { name: "查看全部结果" }),
  ).toHaveCount(0);
  await expect.poll(() => state.history[0]).toBe("歌手");
  await expect(page.getByRole("region", { name: "操作提示" })).toContainText(
    "绑定酷狗音乐后即可播放",
  );
  await page.reload();
  await expect(source).toHaveText("酷狗");
});
