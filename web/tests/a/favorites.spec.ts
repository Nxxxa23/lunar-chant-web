import { expect, test, type Page } from "@playwright/test";
import { defaultCloudSettings, themePresets } from "@/shared/lib/settingsState";
import {
  interceptAccountData,
  localPlayback,
  interceptSilentAudio,
} from "./account-data-fixtures";
import type {
  AccountSummary,
  PlaylistImport,
  Playlist,
  Track,
} from "@/shared/contracts";

const account: AccountSummary = {
  id: "11",
  provider: "netease",
  providerUserId: "20",
  nickname: "测试账号",
  avatarUrl: null,
  vip: false,
  authorizationStatus: "AUTHORIZED",
  credentialVersion: "1",
};
const syncedAt = "2026-12-21T00:00:00Z";

function song(key: string, title = `测试曲目 ${key}`): Track {
  return {
    id: "netease:" + Buffer.from(key).toString("base64url"),
    provider: "netease",
    providerTrackKey: key,
    title,
    artists: ["测试歌手"],
    album: "测试专辑",
    coverUrl: null,
    durationMs: 180_000,
    providerData: {},
  };
}

function members(tracks: Track[]): Playlist["members"] {
  return tracks.map((track, i) => ({
    memberId: String(i + 1),
    track,
    origin: "REMOTE",
    providerEntryId: null,
  }));
}

function playlist(id: string, title: string, tracks: Track[] = []): Playlist {
  return {
    id,
    title,
    provider: account.provider,
    providerPlaylistId: `remote-${id}`,
    providerOwnerUserId: account.providerUserId,
    globalCollectionId: null,
    description: "",
    coverUrl: null,
    members: members(tracks),
    syncedAt,
  };
}

const one = song("1", "晴天");
const two: Track = {
  ...song("abc", "青花瓷"),
  id: "kugou:YWJj",
  provider: "kugou",
};
const mainList = playlist("1", "周杰伦精选", [one, two, one]);
const user = {
  id: "1",
  username: "fixture_user",
  storageKey: "fe364453-f2ca-474c-b575-07dd6909ad9f",
};
async function setup(
  page: Page,
  items: Playlist[] = [],
  accounts: AccountSummary[] = [account],
) {
  await interceptAccountData(page);
  const state = { items, favorites: [] as Track[] };
  await page.route("**/api/v1/session", (route) =>
    route.fulfill({
      json: { user, revision: 5, bindingRevision: 1, accounts },
    }),
  );
  await page.route("**/api/v1/playlists", (route) => {
    if (route.request().method() === "GET")
      return route.fulfill({ json: { items: state.items } });
    const { title, tracks } = route.request().postDataJSON();
    const list = playlist("102", title, tracks);
    list.provider = null;
    list.providerPlaylistId = null;
    state.items.push(list);
    return route.fulfill({ status: 201, json: list });
  });
  await page.route("**/api/v1/favorites", (route) =>
    route.fulfill({
      json: {
        items: state.favorites,
        trackIds: state.favorites.map((t) => t.id),
      },
    }),
  );
  await page.route("**/api/v1/favorites/*", (route) => {
    const { track, present } = route.request().postDataJSON();
    if (present) state.favorites.unshift(track);
    else state.favorites = state.favorites.filter((t) => t.id !== track.id);
    return route.fulfill({ json: { trackId: track.id, present } });
  });
  await page.route("**/api/v1/playlists/102**", (route) => {
    const path = new URL(route.request().url()).pathname;
    const list = state.items.find((item) => item.id === "102")!;
    if (path.endsWith("/members")) {
      const { tracks, track } = route.request().postDataJSON();
      for (const entry of tracks ?? [track]) {
        list.members.push({
          memberId: String(list.members.length + 1),
          origin: "LOCAL",
          track: entry,
          providerEntryId: null,
        });
      }
    } else if (path.includes("/members/"))
      list.members = list.members.filter(
        (m) => m.memberId !== path.split("/").pop(),
      );
    else if (route.request().method() === "PATCH")
      list.title = route.request().postDataJSON().title;
    else if (route.request().method() === "DELETE") {
      state.items = state.items.filter((item) => item.id !== list.id);
      return route.fulfill({ status: 204 });
    }
    return route.fulfill({ json: list });
  });
  return state;
}

test("day mode keeps empty playlists light and floats the player above the page", async ({
  page,
}) => {
  await setup(page, [playlist("1", "空歌单")]);
  const assetId = "4076db32-210f-4631-9e3e-55fd89b10ca6";
  await page.route("**/api/v1/me/assets/" + assetId, (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" fill="white"/></svg>',
    }),
  );
  await page.route("**/api/v1/me/settings", (route) =>
    route.fulfill({
      json: {
        version: 1,
        data: {
          ...defaultCloudSettings,
          appearance: {
            ...defaultCloudSettings.appearance,
            ...themePresets.day,
            themeMode: "day",
          },
          player: {
            ...defaultCloudSettings.player,
            backgroundMode: "custom",
            background: {
              ...defaultCloudSettings.player.background,
              mode: "image",
              assetId,
              opacity: 1,
            },
          },
        },
      },
    }),
  );
  await page.goto("/favorites");
  await expect(page.getByText("空歌单")).toHaveCSS("color", "rgb(16, 24, 39)");
  for (const viewport of [
    { width: 390, height: 844 },
    { width: 1440, height: 900 },
  ]) {
    await page.setViewportSize(viewport);
    const main = await page.getByRole("main").boundingBox();
    const disc = await page.getByLabel("打开全屏播放器").boundingBox();
    expect(main!.y + main!.height).toBe(viewport.height);
    expect(disc!.x + disc!.width / 2).toBe(viewport.width / 2);
    expect(disc!.y + disc!.height).toBeLessThan(viewport.height);
    await expect(page.locator(".auth-entry-player")).toHaveCSS(
      "position",
      "absolute",
    );
  }
  await page.getByLabel("打开全屏播放器").press("Enter");
  const player = page.locator("[data-fullscreen-player]");
  await expect(player).toHaveCSS("--color-bg", "#070a10");
  await expect(player.locator('img[src$="' + assetId + '"] + div')).toHaveCSS(
    "background-color",
    "rgba(7, 10, 16, 0.73)",
  );
});

test("unbound users can create, rename, append duplicate entries, remove one member and confirm deletion", async ({
  page,
}, testInfo) => {
  const state = await setup(page, [], []);
  state.favorites = [one, two];
  await page.goto("/favorites");
  const main = page.getByRole("main");
  const button = (name: string) =>
    main.getByRole("button", { name, exact: true });
  await button("新建歌单").click();
  await page.getByLabel("歌单名称").fill("通勤");
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("checkbox", { name: "晴天" }).check();
  await dialog.getByRole("checkbox", { name: "青花瓷" }).check();
  await page.screenshot({
    path: testInfo.outputPath("create.png"),
    animations: "disabled",
  });
  await button("创建歌单").click();
  await expect(page).toHaveURL(/favorites\?id=102$/);
  await button("重命名歌单").click();
  await page.getByLabel("歌单名称").fill("夜间通勤");
  await button("保存").click();
  await expect(main.getByRole("heading", { name: "夜间通勤" })).toBeVisible();
  await button("添加歌曲").click();
  await dialog.getByRole("button", { name: /夜间通勤/ }).click();
  await dialog.getByRole("checkbox", { name: "晴天" }).check();
  await button("添加到歌单").click();
  await expect(main.getByText("晴天", { exact: true })).toHaveCount(2);
  await button("播放歌曲").first().click();
  await expect(page.getByRole("region", { name: "操作提示" })).toContainText(
    "绑定网易云音乐后即可播放",
  );
  await button("移出歌单").first().click();
  await expect(main.getByText("晴天", { exact: true })).toHaveCount(1);
  expect(state.items[0].members.map((m) => m.memberId)).toEqual(["2", "3"]);
  await button("删除歌单").click();
  await button("取消").click();
  expect(state.items.length).toBe(1);
  await button("删除歌单").click();
  await button("确认删除").click();
  await expect(button("新建歌单")).toBeVisible();
  expect(state.items).toEqual([]);
  expect(state.favorites).toEqual([one, two]);
});

for (const { themeMode, viewport } of [
  { themeMode: "night", viewport: { width: 1440, height: 900 } },
  { themeMode: "day", viewport: { width: 390, height: 844 } },
] as const) {
  test.describe(themeMode + " grouped playlist picker", () => {
    test.use({ viewport, hasTouch: themeMode === "day" });

    test("bulk selection follows sources, survives filtering and submits unique tracks", async ({
      page,
    }, testInfo) => {
      const extra = Array.from({ length: 45 }, (_, i) => song(String(200 + i)));
      const longTitle = "收藏的现场和翻唱版本 · 周末从头听到尾的歌单";
      const state = await setup(page, [
        mainList,
        playlist("7", longTitle, extra),
      ]);
      state.favorites = [one];
      if (themeMode === "day") {
        await page.route("**/api/v1/me/assets/picker-background", (route) =>
          route.fulfill({
            status: 302,
            headers: { Location: "/auth-moon.webp" },
          }),
        );
      }
      await page.route("**/api/v1/me/settings", (route) =>
        route.fulfill({
          json: {
            version: 0,
            data: {
              ...defaultCloudSettings,
              appearance: {
                ...defaultCloudSettings.appearance,
                ...themePresets[themeMode],
                themeMode,
                ...(themeMode === "day"
                  ? {
                      accentColor: "#6c337d",
                      background: {
                        ...defaultCloudSettings.appearance.background,
                        mode: "image",
                        assetId: "picker-background",
                      },
                    }
                  : {}),
              },
            },
          },
        }),
      );
      await page.goto("/favorites");
      await page.getByRole("button", { name: "新建歌单" }).click();
      const dialog = page.getByRole("dialog");
      const selected = dialog.getByRole("status");
      const favorites = dialog.getByRole("checkbox", {
        name: "全选「本站喜欢的歌曲」",
      });
      const jay = dialog.getByRole("checkbox", { name: "全选「周杰伦精选」" });
      const jayHeader = dialog.getByRole("button", { name: /周杰伦精选/ });
      await expect(jayHeader).toHaveAttribute("aria-expanded", "false");
      if (themeMode === "day") await favorites.tap();
      else await favorites.press("Space");
      await expect(jay).toBeChecked({ indeterminate: true });
      await expect(selected).toHaveText("已选 1 首");
      await jayHeader.click();
      await expect(
        dialog.getByRole("checkbox", { name: "晴天" }),
      ).toBeChecked();
      await expect(dialog.getByRole("checkbox", { name: "晴天" })).toHaveCount(
        1,
      );
      await dialog.getByLabel("歌单名称").fill("周末歌单");
      await page.screenshot({
        path: testInfo.outputPath("create-grouped.png"),
        animations: "disabled",
      });
      const filter = dialog.getByRole("searchbox", { name: "筛选歌曲" });
      await filter.fill("晴天");
      await expect(jayHeader).toContainText("1 首匹配 · 共 2 首");
      await jay.click();
      await expect(selected).toHaveText("已选 2 首");
      await jay.click();
      await expect(favorites).not.toBeChecked();
      await expect(selected).toHaveText("已选 0 首");
      await jay.click();
      await filter.fill("");
      await dialog.getByRole("button", { name: new RegExp(longTitle) }).click();
      await expect(
        dialog.getByRole("checkbox", { name: "测试曲目 244" }),
      ).toHaveCount(0);
      await dialog
        .getByRole("checkbox", { name: "全选「" + longTitle + "」" })
        .click();
      await expect(selected).toHaveText("已选 47 首");
      await dialog.getByRole("button", { name: "创建歌单" }).click();
      await expect(page).toHaveURL(/favorites\?id=102$/);
      expect(state.items.at(-1)?.members.map(({ track }) => track.id)).toEqual(
        [one, two, ...extra].map(({ id }) => id),
      );

      await page.getByRole("button", { name: "添加歌曲" }).click();
      await jay.click();
      await expect(selected).toHaveText("已选 2 首");
      const add = dialog.getByRole("button", { name: "添加到歌单" });
      await expect(add).toBeInViewport();
      await page.screenshot({
        path: testInfo.outputPath("add-grouped.png"),
        animations: "disabled",
      });
      const response = page.waitForResponse("**/api/v1/playlists/102/members");
      await add.click();
      expect((await response).request().postDataJSON()).toEqual({
        tracks: [one, two],
      });
      await expect(dialog).toHaveCount(0);
      expect(
        state.items
          .at(-1)
          ?.members.slice(-2)
          .map(({ track }) => track.id),
      ).toEqual([one.id, two.id]);
    });
  });
}

test("selective import keeps retry keys and uses a fresh key for a second copy", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const state = await setup(page);
  const inputs: PlaylistImport[] = [];
  const lists = [
    playlist("1", "周杰伦精选", [one, one]),
    playlist("2", "我喜欢的音乐", [one]),
  ];
  await page.route("**/api/v1/playlists/remote?*", (route) =>
    route.fulfill({
      json: {
        items: lists.map(({ members, ...item }, i) => ({
          ...item,
          isFavorite: i === 1,
          trackCount: members.length,
        })),
      },
    }),
  );
  await page.route("**/api/v1/playlists/import", async (route) => {
    const input: PlaylistImport = route.request().postDataJSON();
    inputs.push(input);
    if (inputs.length === 2)
      return route.fulfill({
        status: 503,
        json: {
          code: "UPSTREAM_UNAVAILABLE",
          message: "平台暂时不可用",
          requestId: "1",
        },
      });
    const item = lists.find(
      (l) => l.providerPlaylistId === input.providerPlaylistId,
    )!;
    const created = {
      ...item,
      id: String(inputs.length),
      title:
        item.title +
        (state.items.some((l) => l.title === item.title) ? "（2）" : ""),
    };
    state.items.push(created);
    if (input.includeFavorites) state.favorites = [one];
    await route.fulfill({
      json: {
        playlist: created,
        favoriteTrackIds: state.favorites.map((t) => t.id),
      },
    });
  });
  await page.goto("/favorites");
  const dialog = page.getByRole("dialog");
  const button = (name: string) =>
    dialog.getByRole("button", { name, exact: true });
  const open = page.getByRole("button", { name: "导入歌单", exact: true });
  await open.click();
  await button("全选").click();
  await expect(dialog).toContainText("已选 2 张歌单 · 3 首");
  await button("酷狗").click();
  await expect(dialog.getByRole("link", { name: "去绑定" })).toBeVisible();
  await button("网易云").click();
  await expect(button("确认导入")).toBeDisabled();
  await button("全选").click();
  await button("取消全选").click();
  await button("全选").click();
  const likes = dialog.getByLabel("同时添加到本站我喜欢的音乐");
  await expect(likes).not.toBeChecked();
  await page.screenshot({
    path: testInfo.outputPath("import-mobile.png"),
    animations: "disabled",
  });
  await button("确认导入").evaluate((el) => {
    (el as HTMLButtonElement).click();
    (el as HTMLButtonElement).click();
  });
  await expect(dialog).toContainText("平台暂时不可用");
  expect(inputs).toHaveLength(2);
  await button("重试").click();
  await button("完成").click();
  expect(inputs[2]).toEqual(inputs[1]);
  expect(inputs[2].includeFavorites).toBe(false);
  expect(state.favorites).toEqual([]);
  await open.click();
  await dialog.getByRole("checkbox", { name: /我喜欢的音乐/ }).check();
  await likes.check();
  await button("确认导入").click();
  await button("完成").click();
  expect(inputs[3].requestId).not.toEqual(inputs[2].requestId);
  expect(inputs[3].includeFavorites).toBe(true);
  expect(state.favorites).toEqual([one]);
  await expect(
    page.getByRole("heading", { name: "我喜欢的音乐（2）" }),
  ).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("playlists-mobile.png"),
    animations: "disabled",
  });
  await page.getByRole("link", { name: "喜欢", exact: true }).click();
  await expect(page.getByText("晴天", { exact: true })).toBeVisible();
});

test("10,000 members support scrolling and filtering without mounting all rows", async ({
  page,
}) => {
  const items = Array.from({ length: 10000 }, (_, i) => song(String(i + 1)));
  await setup(page, [playlist("7", "万首", items)]);
  await page.goto("/favorites?id=7");
  const main = page.getByRole("main");
  await expect(main.getByText("10000 首歌曲", { exact: false })).toBeVisible();
  await main.evaluate((el) => (el.scrollTop = el.scrollHeight));
  await expect(
    main.getByText("测试曲目 10000", { exact: true }),
  ).toBeInViewport();
  expect(
    await main.getByRole("button", { name: "播放歌曲", exact: true }).count(),
  ).toBeLessThan(90);
  await main.getByLabel("筛选歌曲").fill("9999");
  await expect(main.getByText("测试曲目 9999", { exact: true })).toBeVisible();
});

for (const { themeMode, hasTouch, viewport } of [
  {
    themeMode: "night",
    hasTouch: false,
    viewport: { width: 1440, height: 900 },
  },
  { themeMode: "day", hasTouch: true, viewport: { width: 390, height: 844 } },
] as const) {
  test.describe(themeMode + " player overlay", () => {
    test.use({ hasTouch, viewport });

    test("the full-screen player keeps the playlist detail and its scroll position underneath", async ({
      page,
    }) => {
      const tracks = Array.from({ length: 60 }, (_, i) => song(String(i + 1)));
      await setup(page, [playlist("7", "通勤歌单", tracks)]);
      await page.route("**/api/v1/me/settings", (route) =>
        route.fulfill({
          json: {
            version: 0,
            data: {
              ...defaultCloudSettings,
              appearance: {
                ...defaultCloudSettings.appearance,
                ...themePresets[themeMode],
                themeMode,
              },
            },
          },
        }),
      );
      await page.goto("/favorites");
      await page.getByRole("button", { name: /通勤歌单/ }).click();
      await expect(page).toHaveURL(/\/favorites\?id=7$/);

      await expect(page.locator("[data-theme]").first()).toHaveAttribute(
        "data-theme",
        themeMode,
      );
      const browse = page.locator("main.auth-entry-content");
      const heading = browse.getByRole("heading", {
        name: "通勤歌单",
        level: 2,
      });
      const filter = browse.getByLabel("筛选歌曲");
      await filter.fill("测试曲目");
      await browse.evaluate((main) => {
        main.scrollTop = 1200;
      });
      expect(await browse.evaluate((main) => main.scrollTop)).toBe(1200);
      const open = page.getByRole("link", { name: "打开全屏播放器" });
      const close = page.getByRole("button", { name: "退出全屏播放器" });

      if (hasTouch) {
        const devBadge = page.getByRole("button", { name: "Collapse badge" });
        if (await devBadge.isVisible()) await devBadge.click();
        await open.tap();
      } else {
        await open.press("Enter");
      }
      await expect(close).toBeVisible();
      await expect(
        page.getByRole("button", { name: "打开播放列表" }),
      ).toBeInViewport();
      await expect(page).toHaveURL(/\/player$/);
      await expect(heading).toBeAttached();
      await expect(
        page.getByRole("link", { name: "歌单", exact: true }),
      ).toHaveAttribute("aria-current", "page");
      expect(await browse.evaluate((main) => main.scrollTop)).toBe(1200);

      if (hasTouch) await close.tap();
      else await close.click();
      await expect(page).toHaveURL(/\/favorites\?id=7$/);
      await expect(filter).toHaveValue("测试曲目");
      expect(await browse.evaluate((main) => main.scrollTop)).toBe(1200);

      await page.goForward();
      await expect(close).toBeVisible();
      await expect(heading).toBeAttached();
      await page.goBack();
      await expect(page).toHaveURL(/\/favorites\?id=7$/);
      await expect(filter).toHaveValue("测试曲目");
    });
  });
}

test("mixed playlist plays an exact duplicate and shares likes with both players", async ({
  page,
}, testInfo) => {
  const state = await setup(
    page,
    [mainList],
    [account, { ...account, id: "12", provider: "kugou" }],
  );
  await interceptSilentAudio(page);
  await page.route("**/api/v1/history/events/**", (route) =>
    route.fulfill({ status: 204 }),
  );
  await page.route("**/api/v1/music/tracks/*/lyrics", (route) =>
    route.fulfill({ json: { lines: [] } }),
  );
  await page.route("**/api/v1/music/tracks/*/source", (route) => {
    const { track } = route.request().postDataJSON();
    expect(route.request().headers()["x-platform-account-id"]).toBe(
      track.provider === "netease" ? "11" : "12",
    );
    return route.fulfill({
      json: {
        mediaUrl: "/api/v1/media/audio/" + track.provider,
        durationMs: 40000,
        expiresAt: "2099-01-01T00:00:00Z",
      },
    });
  });
  await page.goto("/favorites?id=1");
  const main = page.getByRole("main");
  await main
    .getByRole("button", { name: "播放歌曲", exact: true })
    .last()
    .click();
  await expect
    .poll(async () => (await localPlayback(page))?.queueIndex)
    .toBe(2);
  expect((await localPlayback(page))?.queue.map((t) => t.provider)).toEqual([
    "netease",
    "kugou",
    "netease",
  ]);
  await main
    .getByRole("button", { name: "喜欢歌曲", exact: true })
    .first()
    .click();
  await expect(
    main.getByRole("button", { name: "取消喜欢", exact: true }),
  ).toHaveCount(2);
  const mini = page.locator(".auth-entry-player");
  await expect(mini.getByRole("button", { name: "取消喜欢" })).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("mixed-list.png"),
    animations: "disabled",
  });
  await mini.getByRole("link").click();
  const full = page.locator("[data-fullscreen-player]");
  await full.getByRole("button", { name: "取消喜欢", exact: true }).click();
  await expect.poll(() => state.favorites).toEqual([]);
  await full.getByRole("button", { name: "打开播放列表" }).click();
  await full.getByRole("button", { name: /青花瓷/ }).click();
  await expect
    .poll(async () => (await localPlayback(page))?.queueIndex)
    .toBe(1);
});

for (const path of ["/favorites", "/local"]) {
  test(
    path +
      " has an in-page loading status and persistent retry after a failed initial request",
    async ({ page }) => {
      await setup(page, [mainList]);
      let release!: () => void;
      const hold = new Promise<void>((resolve) => (release = resolve));
      let fail = true;
      await page.route("**/api/v1/playlists", async (route) => {
        if (!fail) return route.fallback();
        await hold;
        return route.fulfill({
          status: 503,
          json: {
            code: "UPSTREAM_ERROR",
            message: "暂时无法读取",
            requestId: "test",
          },
        });
      });
      await page.goto(path);
      const main = page.getByRole("main");
      try {
        await expect(main.getByRole("status")).toContainText("正在加载");
      } finally {
        release();
      }
      await page.getByRole("button", { name: "关闭提示", exact: true }).click();
      await expect(main.getByRole("alert")).toContainText("暂时无法读取");
      fail = false;
      await main.getByRole("button", { name: "重新加载" }).click();
      await expect(
        main.getByText(
          path === "/favorites" ? "周杰伦精选" : "还没有喜欢的歌曲。",
          { exact: true },
        ),
      ).toBeVisible();
    },
  );
}
