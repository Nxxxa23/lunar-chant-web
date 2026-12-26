import { expect, test, type Page } from "@playwright/test";
import {
  interceptAccountData,
  localPlayback,
  interceptSilentAudio,
} from "./account-data-fixtures";
import type { AccountSummary, HistorySummary, Track } from "@/shared/contracts";

test.use({ timezoneId: "America/Los_Angeles" });

const netease: AccountSummary = {
  id: "515",
  provider: "netease",
  providerUserId: "14",
  nickname: "网易云账号",
  avatarUrl: null,
  vip: true,
  authorizationStatus: "AUTHORIZED",
  credentialVersion: "1",
};
const kugou: AccountSummary = {
  ...netease,
  id: "516",
  provider: "kugou",
  nickname: "酷狗账号",
  avatarUrl: "/fixtures/platform.png",
};
const pixel = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAFCAIAAAD38zoCAAAAFElEQVR4nGNMXvmRARtgwipKXQkA9u8CBxj5ZNIAAAAASUVORK5CYII=",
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
    favorites: library,
    historyReads: 0,
    failHistory: false,
  };
  await interceptAccountData(page);
  await page.route(
    `**/api/v1/music/membership?provider=${account.provider}`,
    (route) => route.fulfill({ json: { tier: "unknown" } }),
  );
  await page.route(
    /\/api\/v1\/(?:session|favorites|playlists|history)(?:\?|$)/,
    async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith("/session")) {
        return route.fulfill({
          json: {
            user: {
              id: "1",
              username: "fixture_user",
              storageKey: "fe364453-f2ca-474c-b575-07dd6909ad9f",
            },
            bindingRevision: 1,
            accounts: [account],
            revision: 6,
          },
        });
      }
      expect(route.request().headers()["x-account-id"]).toBe("1");
      expect(route.request().headers()["x-session-revision"]).toBe("6");
      if (url.pathname.endsWith("/favorites"))
        return route.fulfill({
          json: {
            items: state.favorites,
            trackIds: state.favorites.map((t) => t.id),
          },
        });
      if (url.pathname.endsWith("/playlists"))
        return route.fulfill({ json: { items: [] } });
      state.historyReads++;
      expect(url.searchParams.get("limit")).toBe("50");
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
          items: recent.map((track, i) => ({
            eventId: "id-" + i,
            sourceName: "当时的昵称",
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
        mediaUrl: "/api/v1/media/audio/fixture",
        durationMs: track.durationMs,
        expiresAt: "2099-01-01T00:00:00Z",
      },
    });
  });
  await interceptSilentAudio(page);
  await page.route("**/api/v1/history/events/*", (route) =>
    route.fulfill({ status: 200, json: {} }),
  );
}

test("likes filter the complete list, persist locally and support undo", async ({
  page,
}) => {
  const favorites = Array.from({ length: 104 }, (_, i) => song(i + 1));
  const target = favorites.at(-1)!;
  const state = await interceptAccount(page, netease, [song(999)], favorites);
  await page.route("**/api/v1/favorites/*", (route) => {
    const { track, present } = route.request().postDataJSON();
    expect(track).toEqual(target);
    state.favorites = present
      ? [track, ...state.favorites]
      : state.favorites.filter((t) => t.id !== track.id);
    return route.fulfill({ json: { trackId: track.id, present } });
  });
  await page.goto("/local");
  const main = page.getByRole("main");
  await expect(main.getByText("104 首歌曲")).toBeVisible();
  await expect(main.getByText("曲目 999", { exact: true })).toHaveCount(0);
  const sources = main.getByRole("group", { name: "喜欢平台" });
  await expect(sources.getByRole("button")).toHaveCount(4);
  const qqSource = sources.getByRole("button", {
    name: "QQ 音乐",
    exact: true,
  });
  await qqSource.press("Enter");
  await expect(main.getByText("0 首歌曲")).toBeVisible();
  await page.reload();
  await expect(qqSource).toHaveAttribute("aria-pressed", "true");
  await expect(main.getByText("0 首歌曲")).toBeVisible();
  await main.getByRole("button", { name: "网易云", exact: true }).click();
  const filter = main.getByPlaceholder("筛选歌曲");
  for (const keyword of [target.title, target.artists[0], target.album!]) {
    await filter.fill(keyword);
    await expect(
      main.getByRole("button", { name: "播放歌曲", exact: true }),
    ).toHaveCount(1);
  }
  await page.reload();
  await expect(filter).toHaveValue(target.album!);
  await expect(
    main.getByRole("button", { name: "网易云", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await main.getByRole("button", { name: "取消喜欢", exact: true }).click();
  await expect(main.getByText(target.title, { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "撤销" }).click();
  await expect(main.getByText(target.title, { exact: true })).toBeVisible();
  await expect.poll(() => state.favorites.length).toBe(104);
});
test("profile keeps ranking and recent history independent and plays the ranked track", async ({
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
        accountId: "1",
        nickname: netease.nickname,
        avatarUrl: null,
        avatarAssetId: null,
      },
    }),
  );

  await page.goto("/profile");
  await expect(page.getByPlaceholder("输入昵称")).toHaveValue(netease.nickname);
  await expect(page.locator("input[aria-label=更换头像]")).toHaveCount(1);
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
    list.getByRole("button", { name: "播放歌曲", exact: true });
  await expect(play(rank)).toHaveCount(20);
  await expect(play(history)).toHaveCount(20);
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
  await play(rank).click();
  await expect
    .poll(async () => (await localPlayback(page))?.currentTrack?.id)
    .toBe(target.id);
  await page.getByRole("link", { name: "管理绑定" }).click();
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
  await page.route("**/api/v1/me/profile", (route) =>
    route.fulfill({
      json: {
        accountId: "1",
        nickname: "月下听歌",
        avatarAssetId: "100",
        avatarUrl: "/fixtures/platform.png",
      },
    }),
  );
  await page.goto("/local");
  const header = page.getByRole("banner");
  const profile = header.getByRole("link", { name: "打开个人主页" });
  const navigation = header.getByRole("navigation");
  const highlight = navigation.locator("span[aria-hidden]");
  const favorites = navigation.getByRole("link", { name: "歌单" });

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
  await profile.getByText("月下听歌", { exact: true }).click();
  await expect(page).toHaveURL(/\/profile$/);
  await expect(highlight).toHaveCSS("transform", "matrix(1, 0, 0, 1, 72, 0)");
});

test("site avatar previews, cancellation, retries and profile commit", async ({
  page,
}) => {
  await interceptAccount(page, kugou, [], []);
  let nickname = "本站昵称";
  let avatarAssetId: string | null = null;
  let avatarOriginalAssetId: string | null = null;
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
    expect(route.request().headers()["x-account-id"]).toBe("1");
    const assetId = String(++uploads);
    return route.fulfill({
      status: 201,
      json: { assetId, kind: "avatar", url: "/api/v1/me/assets/" + assetId },
    });
  });
  await page.route("**/api/v1/me/profile", async (route) => {
    if (route.request().method() === "PATCH") {
      const patch = route.request().postDataJSON();
      if (patch.avatarAssetId) {
        if (++writes === 1) {
          await heldWrite;
          expect(patch.avatarCrop.rotation).toBe(90);
          avatarOriginalAssetId = patch.avatarOriginalAssetId;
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
        accountId: "1",
        nickname,
        avatarAssetId,
        avatarOriginalAssetId,
        avatarCrop: null,
        avatarUrl: avatarAssetId ? "/api/v1/me/assets/" + avatarAssetId : null,
      },
    });
  });
  await page.goto("/profile");
  const name = page.getByLabel("显示昵称");
  await expect(name).toHaveValue("本站昵称");
  await name.fill(" 新昵称 ");
  await name.press("Enter");
  await expect(name).toHaveValue("新昵称");
  const avatar = page.getByRole("complementary").getByAltText("个人头像");
  const topAvatar = page
    .getByRole("link", { name: "打开个人主页" })
    .getByAltText("个人头像");
  const input = page.locator('input[aria-label="更换头像"]');
  const file = { name: "avatar.png", mimeType: "image/png", buffer: pixel };
  await input.setInputFiles(file);
  const dialog = page.getByRole("dialog", { name: "裁剪头像" });
  await expect(dialog.getByLabel("顶栏头像预览")).toBeVisible();
  await dialog.getByRole("button", { name: "取消" }).click();
  expect(uploads).toBe(0);
  await input.setInputFiles(file);
  await dialog.getByRole("button", { name: "旋转90°" }).click();
  await dialog.getByRole("slider").press("ArrowRight");
  await dialog.getByRole("button", { name: "保存头像" }).click();
  try {
    await expect.poll(() => writes).toBe(1);
    await expect(avatar).toHaveCount(0);
    await expect(dialog.getByRole("button", { name: "保存中" })).toBeDisabled();
  } finally {
    releaseWrite();
  }
  await expect(avatar).toHaveAttribute("src", "/api/v1/me/assets/2");
  await expect(topAvatar).toHaveAttribute("src", "/api/v1/me/assets/2");
  await page.getByRole("button", { name: "重新裁剪" }).click();
  await dialog.getByRole("button", { name: "保存头像" }).click();
  await expect(dialog.getByRole("alert")).toContainText("资料写入失败");
  await expect(avatar).toHaveAttribute("src", "/api/v1/me/assets/2");
  expect(uploads).toBe(3);
  await page.reload();
  await expect(name).toHaveValue("新昵称");
  await expect(avatar).toHaveAttribute("src", "/api/v1/me/assets/2");
});

test("imports a platform nickname separately from the avatar", async ({
  page,
}) => {
  await interceptAccount(page, kugou, [], []);
  await page.route("**/api/v1/me/profile/import", (route) => {
    expect(route.request().postDataJSON()).toEqual({
      provider: "kugou",
      nickname: true,
      avatar: false,
    });
    return route.fulfill({
      json: {
        accountId: "1",
        nickname: kugou.nickname,
        avatarAssetId: null,
        avatarUrl: null,
      },
    });
  });
  await page.goto("/profile#music-accounts");
  await expect(page.getByLabel("显示昵称")).toHaveValue("fixture_user");
  await page.getByRole("button", { name: "导入资料" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("checkbox", { name: "头像" }).uncheck();
  await dialog.getByRole("button", { name: "确认导入" }).click();
  await expect(page.getByLabel("显示昵称")).toHaveValue(kugou.nickname);
  await expect(page.getByRole("banner").getByAltText("个人头像")).toHaveCount(
    0,
  );
});

test("history preserves two events of one song and the old source after rebinding, while only ranking switches", async ({
  page,
}, info) => {
  const oldName = "上一个网易云账号的长昵称用于确认窄屏不会撑开页面";
  const original = song(1);
  const other: Track = { ...song(2), provider: "kugou", id: "kugou:Mg" };
  const fourth = song(3);
  const qqMid = "QQMid4";
  const qqSong: Track = {
    ...song(4),
    provider: "qq",
    providerTrackKey: qqMid,
    id: "qq:" + Buffer.from(qqMid).toString("base64url"),
    providerData: { qqSongMid: qqMid },
  };
  const sourceNames = {
    netease: oldName,
    kugou: "之前的酷狗昵称",
    qq: "之前的QQ昵称",
  };
  const events = [original, original, other, fourth, qqSong].map(
    (track, i) => ({
      eventId: "event-" + i,
      track,
      sourceName: sourceNames[track.provider],
      playedAt: "2026-11-07T01:05:00Z",
    }),
  );
  await interceptAccount(
    page,
    { ...netease, id: "16", nickname: "换绑后的网易云" },
    [],
    [],
  );
  await page.route("**/api/v1/history?*", (route) => {
    const url = new URL(route.request().url());
    const after = url.searchParams.get("cursor");
    expect(url.searchParams.get("limit")).toBe("50");
    if (after) expect(after).toBe("next");
    return route.fulfill({
      json: after
        ? { items: events.slice(2), nextCursor: null }
        : { items: events.slice(0, 2), nextCursor: "next" },
    });
  });
  const summaryPlatforms: string[] = [];
  await page.route("**/api/v1/history/summary?*", (route) => {
    const params = new URL(route.request().url()).searchParams;
    expect(params.get("tz")).toBe("America/Los_Angeles");
    const provider = params.get("provider");
    expect(provider).toMatch(/^(netease|kugou|qq)$/);
    summaryPlatforms.push(provider!);
    const topTracks = {
      netease: { track: original, listenedMs: 80000, playCount: 2 },
      kugou: { track: other, listenedMs: 35000, playCount: 1 },
      qq: { track: qqSong, listenedMs: 5000, playCount: 1 },
    };
    const days = heatmap();
    days[0].count = 3;
    return route.fulfill({
      json: {
        listenedMs: 120000,
        playCount: 3,
        days,
        topTracks: [topTracks[provider as keyof typeof topTracks]],
      },
    });
  });
  await interceptSilentAudio(page);
  let identity = "";
  await page.route("**/api/v1/history/events/*", (route) =>
    route.fulfill({ status: 200, json: {} }),
  );
  await page.route("**/api/v1/music/tracks/*/source", (route) => {
    identity = route.request().headers()["x-platform-account-id"];
    return route.fulfill({
      json: {
        mediaUrl: "/api/v1/media/audio/rebind",
        durationMs: 40000,
        expiresAt: "2099-01-01T00:00:00Z",
      },
    });
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/profile");
  const timeline = page.getByRole("region", { name: "最近听歌记录" });
  const ranking = page.getByRole("region", { name: "听歌次数排行" });
  const source = ranking.getByRole("group", { name: "排行平台" });
  await expect(timeline.getByTitle(oldName)).toHaveCount(2);
  await expect(timeline.getByText(original.title, { exact: true })).toHaveCount(
    2,
  );
  await expect(timeline.getByText("11-06 17:05")).toHaveCount(2);
  await expect(ranking.getByText("2 次", { exact: true })).toBeVisible();
  await expect(page.getByTitle("2025-11-02: 3 次")).toHaveCount(1);
  await expect(page.getByText("2 分钟", { exact: true })).toBeVisible();
  await timeline.getByRole("button", { name: "加载更多" }).click();
  await expect(
    timeline.getByRole("button", { name: "播放歌曲", exact: true }),
  ).toHaveCount(5);
  await source.getByRole("button", { name: "酷狗" }).click();
  await expect(ranking.getByText("1 次", { exact: true })).toBeVisible();
  await expect(ranking.getByText(original.title, { exact: true })).toHaveCount(
    0,
  );
  await expect(timeline.getByTitle("之前的酷狗昵称")).toBeVisible();
  await expect(timeline.getByTitle(oldName)).toHaveCount(3);
  const qqSource = source.getByRole("button", { name: "QQ 音乐", exact: true });
  await qqSource.press("Enter");
  await expect(ranking.getByText(qqSong.title, { exact: true })).toBeVisible();
  await expect(ranking.getByText(other.title, { exact: true })).toHaveCount(0);
  expect(summaryPlatforms.at(-1)).toBe("qq");
  await expect(timeline.getByTitle("之前的QQ昵称")).toBeVisible();
  await expect(page.getByText("2 分钟", { exact: true })).toBeVisible();
  await expect(page.getByText("3 次", { exact: true })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "搜索平台" })).toHaveText(
    "网易云",
  );
  await page.screenshot({
    path: info.outputPath("history-wide.png"),
    animations: "disabled",
  });
  await timeline
    .getByRole("button", { name: "播放歌曲", exact: true })
    .nth(1)
    .click();
  await expect.poll(() => identity).toBe("16");
  await expect
    .poll(async () => (await localPlayback(page))?.queueIndex)
    .toBe(1);
  await page.setViewportSize({ width: 390, height: 844 });
  await timeline.scrollIntoViewIfNeeded();
  await page.screenshot({
    path: info.outputPath("history-mobile.png"),
    animations: "disabled",
  });
  expect(
    await page
      .getByRole("main")
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  ).toBe(true);
  await page.reload();
  await expect(qqSource).toHaveAttribute("aria-pressed", "true");
  await expect(ranking.getByText(qqSong.title, { exact: true })).toBeVisible();
});
test("history load failure retries and distinguishes an empty account", async ({
  page,
}) => {
  const state = await interceptAccount(page, netease, [], []);
  state.failHistory = true;
  await page.goto("/profile");
  await expect(
    page.getByRole("alert").filter({ hasText: "暂时无法读取播放记录" }),
  ).toBeVisible();
  await expect(page.getByText("还没有播放记录。")).toHaveCount(0);
  state.failHistory = false;
  await page.getByRole("button", { name: "重试", exact: true }).click();
  await expect(page.getByText("还没有播放记录。")).toBeVisible();
  await expect(page.getByText("0 次", { exact: true })).toBeVisible();
});

test("timeline can page beyond 500 events without changing the 371-day totals", async ({
  page,
}) => {
  await interceptAccount(page, netease, [], []);
  await page.route("**/api/v1/history?*", (route) => {
    const params = new URL(route.request().url()).searchParams;
    const start = Number(params.get("cursor") || "0");
    const items = Array.from({ length: Math.min(50, 501 - start) }, (_, i) => ({
      eventId: String(501 - start - i),
      track: song(start + i + 1),
      playedAt: "2026-11-07T01:05:00Z",
      sourceName: "原账号",
    }));
    return route.fulfill({
      json: { items, nextCursor: start < 500 ? String(start + 50) : null },
    });
  });
  await page.route("**/api/v1/history/summary?*", (route) =>
    route.fulfill({
      json: {
        listenedMs: 501 * 60000,
        playCount: 501,
        topTracks: [],
        days: heatmap().map((day, i) => ({ ...day, count: i === 0 ? 501 : 0 })),
      },
    }),
  );
  await page.goto("/profile");
  await expect(page.getByText("501 次", { exact: true })).toBeVisible();
  const timeline = page.getByRole("region", { name: "最近听歌记录" });
  const more = timeline.getByRole("button", { name: "加载更多" });
  for (let i = 0; i < 10; i++) {
    await more.press("Enter");
    await expect(
      timeline.getByText("曲目 " + (51 + i * 50), { exact: true }),
    ).toHaveCount(1);
  }
  await expect(more).toHaveCount(0);
  await expect(page.getByTitle("2025-11-02: 501 次")).toHaveCount(1);
  await expect(page.getByText("8 小时 21 分钟")).toBeVisible();
  await expect(page.getByText("501 次", { exact: true })).toBeVisible();
});

test("summary failure leaves the successful timeline visible, phone heatmap starts at the latest day", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await interceptAccount(page, netease, [song(1)], []);
  let fail = true;
  await page.route("**/api/v1/history/summary?*", (route) =>
    fail
      ? route.fulfill({
          status: 503,
          json: {
            code: "UPSTREAM_ERROR",
            message: "暂时无法读取统计",
            requestId: "test",
          },
        })
      : route.fulfill({
          json: {
            listenedMs: 5000,
            playCount: 0,
            topTracks: [],
            days: heatmap().map((day) => ({ ...day, count: 0 })),
          },
        }),
  );
  await page.goto("/profile");
  await expect(page.getByRole("main").getByRole("alert")).toContainText(
    "暂时无法读取统计",
  );
  const timeline = page.getByRole("region", { name: "最近听歌记录" });
  await expect(timeline.getByText("曲目 1", { exact: true })).toBeVisible();
  fail = false;
  await page.getByRole("button", { name: "重试", exact: true }).click();
  await expect(page.getByText("5 秒", { exact: true })).toBeVisible();
  const heat = page.getByLabel("每日有效播放次数");
  await heat.scrollIntoViewIfNeeded();
  await expect(heat.locator("span[title]")).toHaveCount(371);
  await expect(heat.locator("span[title]").last()).toBeInViewport();
  await expect(heat.locator("span[title]").last()).toHaveCSS(
    "background-color",
    "rgb(48, 55, 68)",
  );
  await page.screenshot({
    path: info.outputPath("night-heatmap.png"),
    animations: "disabled",
  });
});
