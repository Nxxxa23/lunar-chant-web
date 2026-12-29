import { expect, test, type Page } from "@playwright/test";
import type {
  ReleaseVersion,
  SessionView,
  SettingsData,
  Track,
  Versioned,
} from "../../src/shared/contracts";
import { defaultCloudSettings } from "../../src/shared/lib/settingsState";
import {
  interceptAccountData,
  interceptSilentAudio,
} from "../a/account-data-fixtures";

async function useSignedInFixture(
  page: Page,
  provider: Track["provider"] = "netease",
) {
  const account: SessionView["accounts"][number] = {
    id: "discovery-account",
    provider,
    providerUserId: "123",
    nickname: "Discovery",
    avatarUrl: null,
    vip: false,
    authorizationStatus: "AUTHORIZED",
    credentialVersion: "1",
  };
  await page.route("**/api/v1/session", (route) =>
    route.fulfill({
      json: {
        user: {
          id: "1",
          username: "fixture_user",
          storageKey: "fe364453-f2ca-474c-b575-07dd6909ad9f",
        },
        bindingRevision: 1,
        accounts: [account],
        qqAuthorizationAvailable: true,
        revision: 1,
      },
    }),
  );
  await interceptAccountData(page);
  await page.route(/\/api\/v1\/(?:playlists)(?:\?|$)/, (route) =>
    route.fulfill({ json: { items: [] } }),
  );
  await page.route("**/api/v1/favorites", (route) =>
    route.fulfill({ json: { items: [], trackIds: [] } }),
  );
  await page.route("**/api/v1/music/recommendations**", (route) =>
    route.fulfill({ json: { sections: [] } }),
  );
  await page.route("**/api/v1/music/membership?provider=netease", (route) =>
    route.fulfill({ json: { tier: "none" } }),
  );
}

test("QQ recommendations restore the bound platform and leave unavailable personal sections explicit", async ({
  page,
}) => {
  await useSignedInFixture(page, "qq");
  await page.route("**/api/v1/music/recommendations?provider=qq", (route) => {
    const track: Track = {
      id: "qq:UmVjb21tZW5k",
      provider: "qq",
      providerTrackKey: "Recommend",
      title: "QQ榜单歌曲",
      artists: [],
      album: null,
      coverUrl: null,
      durationMs: 120_000,
      providerData: {},
    };
    return route.fulfill({
      json: {
        sections: [
          {
            key: "vip",
            items: [],
            error: {
              code: "QQ_PERSONAL_RECOMMENDATION_UNAVAILABLE",
              message: "QQ音乐个性化推荐暂未开放授权。",
              requestId: "fixture",
            },
          },
          { key: "private", items: [] },
          { key: "treasure", items: [] },
          { key: "trend", items: [track] },
        ],
      },
    });
  });
  await page.goto("/");
  const selector = page.getByRole("group", { name: "推荐平台" });
  await expect(
    selector.getByRole("button", { name: "QQ 音乐" }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(
    page.getByText("QQ音乐个性化推荐暂未开放授权。", { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "飙升榜" })).toBeVisible();
  await expect(page.getByText("QQ榜单歌曲", { exact: true })).toBeVisible();
  await selector.getByRole("button", { name: "酷狗" }).click();
  await expect(page.locator('[data-recommend-slide="backward"]')).toBeVisible();
  await expect(page.getByText("QQ榜单歌曲", { exact: true })).toHaveCount(0);
  await selector.getByRole("button", { name: "QQ 音乐" }).click();
  await expect(page.locator('[data-recommend-slide="forward"]')).toBeVisible();
  await expect(page.getByText("QQ榜单歌曲", { exact: true })).toBeVisible();
});

test("recommendation carousels let the homepage scroll vertically", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await useSignedInFixture(page);
  const tracks: Track[] = Array.from({ length: 8 }, (_, index) => {
    const key = String(100 + index);
    return {
      id: "netease:" + Buffer.from(key).toString("base64url"),
      provider: "netease",
      providerTrackKey: key,
      title: "推荐测试曲目 " + (index + 1),
      artists: [],
      album: null,
      coverUrl: null,
      durationMs: 40_000,
      providerData: {},
    };
  });
  await page.route("**/api/v1/music/recommendations**", (route) =>
    route.fulfill({
      json: {
        sections: [
          { key: "vip", items: tracks.slice(0, 2) },
          { key: "private", items: tracks.slice(0, 2) },
          { key: "treasure", items: tracks },
        ],
      },
    }),
  );
  await page.goto("/");

  const main = page.getByRole("main");
  const scrollTop = () => main.evaluate((element) => element.scrollTop);
  for (const name of ["每日推荐", "私人雷达"]) {
    const carousel = page.getByRole("group", { name });
    const selected = carousel.locator('button[aria-current="true"]');
    await expect(selected).toHaveText(tracks[0].title);

    await carousel.hover();
    const before = await scrollTop();
    await page.mouse.wheel(0, 120);
    await expect.poll(scrollTop).toBeGreaterThan(before);
    await expect(selected).toHaveText(tracks[0].title);

    await carousel.hover();
    await page.mouse.wheel(120, 0);
    await expect(selected).toHaveText(tracks[1].title);
    await carousel.press("ArrowLeft");
    await expect(selected).toHaveText(tracks[0].title);
  }
  await main.evaluate((node) => {
    node.scrollTop = 0;
  });
  await page.setViewportSize({ width: 320, height: 680 });
  const first = page
    .getByRole("group", { name: "每日推荐" })
    .locator('button[aria-current="true"]');
  const mini = page.getByRole("link", { name: "打开全屏播放器" });
  await expect
    .poll(async () => {
      const card = await first.boundingBox();
      const player = await mini.boundingBox();
      return !!card && !!player && card.y + card.height < player.y;
    })
    .toBe(true);
  await page.screenshot({
    animations: "disabled",
    path: testInfo.outputPath("recommend-mobile.png"),
  });
});

test("recommendations show member badges, playback reasons and partial loading errors", async ({
  page,
}) => {
  await useSignedInFixture(page);
  const base: Track = {
    id: "netease:MQ",
    provider: "netease",
    providerTrackKey: "1",
    title: "会员推荐曲目",
    artists: [],
    album: null,
    coverUrl: null,
    durationMs: 40_000,
    providerData: {
      playbackRequirement: "vip",
      playbackMembership: "netease-vip",
    },
  };
  const unmarked: Track = {
    ...base,
    id: "netease:Mg",
    providerTrackKey: "2",
    title: "待确认曲目",
    providerData: {},
  };
  const memberMessage =
    "这首歌完整播放需要黑胶SVIP，当前账号没有相应的播放权限。";
  await page.route("**/api/v1/music/recommendations**", (route) =>
    route.fulfill({
      json: {
        sections: [
          { key: "vip", items: [base] },
          { key: "treasure", items: [unmarked] },
          {
            key: "trend",
            items: [],
            error: {
              code: "UPSTREAM_REQUEST_REJECTED",
              message: "网易云未完成这次请求。",
              requestId: "recommend-req",
              platform: { operation: "recommend", upstreamCode: 90001 },
            },
          },
        ],
      },
    }),
  );
  await page.route("**/api/v1/music/tracks/**/source", (route) =>
    route.fulfill({
      status: 403,
      json: {
        code: "TRACK_VIP_REQUIRED",
        message: memberMessage,
        requestId: "play-req",
      },
    }),
  );

  await page.goto("/");
  await expect(
    page
      .getByRole("group", { name: "每日推荐" })
      .getByTitle("完整播放需黑胶VIP"),
  ).toBeVisible();
  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: "平台码 90001，请求编号 recommend-req" }),
  ).toBeVisible();
  const row = page.getByRole("button", { name: /待确认曲目/ });
  await row.getByRole("button", { name: "播放歌曲" }).click();
  const notices = page.getByRole("region", { name: "操作提示" });
  await expect(notices.getByRole("alert")).toContainText(memberMessage);
  await expect(
    notices.getByRole("button", { name: "重试", exact: true }),
  ).toHaveCount(0);
  await expect(row.getByTitle("完整播放需黑胶SVIP")).toBeVisible();
});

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
  await expect(page.locator("[data-theme]").first()).toHaveAttribute(
    "inert",
    "",
  );
  await closePlayer.focus();
  await page.keyboard.press("Tab");
  await expect(page.locator("[data-fullscreen-player] :focus")).toHaveCount(1);
  expect(
    await audio?.evaluate(
      (element) => element === document.querySelector("audio"),
    ),
  ).toBe(true);
  await closePlayer.click();
  await expect(page).toHaveURL(/\/$/);

  await page.getByRole("link", { name: "喜欢", exact: true }).click();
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

test("QQ quality labels follow membership changes and explicit grants", async ({
  page,
}, testInfo) => {
  const now = Date.now();
  await page.clock.setFixedTime(now);
  await useSignedInFixture(page, "qq");
  let membership: {
    tier: string;
    checkPerTrack?: boolean;
    qualities?: string[];
  } = { tier: "qq-green", checkPerTrack: true };
  let cloud: Versioned<SettingsData> = {
    version: 1,
    data: { ...defaultCloudSettings, playbackQuality: { qq: "qq-master" } },
  };
  await page.route("**/api/v1/me/settings", (route) => {
    if (route.request().method() === "PUT")
      cloud = {
        version: cloud.version + 1,
        data: route.request().postDataJSON().data,
      };
    return route.fulfill({ json: cloud });
  });
  await page.route("**/api/v1/music/membership?provider=qq", (route) =>
    route.fulfill({ json: membership }),
  );
  await page.goto("/settings");
  const group = page.getByRole("group", { name: "QQ音乐", exact: true });
  const lossless = group.getByRole("radio", {
    name: /无损.*音乐包、豪华绿钻、超级会员/,
  });
  const hires = group.getByRole("radio", {
    name: /Hi-Res.*豪华绿钻、超级会员/,
  });
  const master = group.getByRole("radio", { name: /臻品母带/ });
  await expect(lossless).toBeEnabled();
  await expect(hires).toBeChecked();
  await expect(
    group.getByRole("radio", { name: /需超级会员/, disabled: true }),
  ).toHaveCount(6);
  await expect.poll(() => cloud.data?.playbackQuality?.qq).toBe("qq-hires");
  let elapsed = 0;
  async function refresh(next: typeof membership) {
    membership = next;
    elapsed += 65000;
    await page.clock.setFixedTime(now + elapsed);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  }
  await refresh({ tier: "unknown" });
  await expect(hires).toBeDisabled();
  expect(cloud.data?.playbackQuality?.qq).toBe("qq-hires");
  await refresh({ tier: "qq-music", qualities: ["qq-lossless"] });
  await expect(lossless).toBeEnabled();
  await expect(hires).toBeDisabled();
  await refresh({ tier: "qq-super", qualities: ["qq-master"] });
  await expect(master).toBeEnabled();
  const quality = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "播放音质" }) })
    .last();
  const groups = quality.getByRole("group");
  await expect(groups).toHaveCount(3);
  const tops = await groups.evaluateAll((nodes) =>
    nodes.map((node) => node.getBoundingClientRect().top),
  );
  expect(new Set(tops).size).toBe(1);
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.screenshot({
    animations: "disabled",
    path: testInfo.outputPath("quality-desktop.png"),
  });
  await expect(lossless).toBeDisabled();
  await refresh({ tier: "none", checkPerTrack: false });
  await expect(master).toBeDisabled();
  await expect(group.getByRole("radio", { name: "高品质" })).toBeChecked();
  await expect.poll(() => cloud.data?.playbackQuality?.qq).toBe("320");
});

test("QQ player samples same-origin thumbnails when switching covers without CORS", async ({
  page,
}) => {
  await useSignedInFixture(page, "qq");
  const tracks: Track[] = ["y.qq.com", "y.gtimg.cn"].map((host, index) => ({
    id: "qq:" + Buffer.from(String(index + 1)).toString("base64url"),
    provider: "qq",
    providerTrackKey: String(index + 1),
    title: "取色测试 " + (index + 1),
    artists: ["歌手"],
    album: null,
    coverUrl: `https://${host}/music/photo_new/T002R300x300M000album${index}.jpg`,
    durationMs: 40000,
    providerData: {},
  }));
  await page.route("**/api/v1/history/events/**", (route) =>
    route.fulfill({ status: 204 }),
  );
  await page.route("**/api/v1/music/membership?provider=qq", (route) =>
    route.fulfill({ json: { tier: "none" } }),
  );
  await page.route("**/api/v1/music/recommendations**", (route) =>
    route.fulfill({ json: { sections: [{ key: "treasure", items: tracks }] } }),
  );
  await page.route("**/api/v1/music/tracks/**/lyrics", (route) =>
    route.fulfill({ json: { lines: [] } }),
  );
  await page.route("**/api/v1/music/tracks/**/source", (route) =>
    route.fulfill({
      json: {
        mediaUrl: "/api/v1/media/audio/palette",
        expiresAt: new Date(Date.now() + 120000).toISOString(),
        durationMs: 40000,
      },
    }),
  );
  await interceptSilentAudio(page);
  await page.route(/photo_new/, (route) => {
    const url = new URL(route.request().url());
    const cover = url.searchParams.get("url") ?? url.href;
    const color = cover === tracks[0].coverUrl ? "#0000ff" : "#800000";
    return route.fulfill({
      contentType: "image/svg+xml",
      body: `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="${color}"/></svg>`,
    });
  });
  await page.goto("/");
  await page
    .getByRole("button", { name: "播放歌曲", exact: true })
    .first()
    .click();
  await expect(page.locator("audio")).toHaveAttribute("src", /palette$/);
  await page.getByRole("link", { name: "打开全屏播放器" }).press("Enter");
  await expect(page).toHaveURL(/[/]player$/);
  const layer = page.locator('[style*="--music-bg-shadow:"]');
  await expect(layer).toHaveCSS("--music-bg-shadow", "rgb(0, 0, 255)");
  await page.getByRole("button", { name: "下一首", exact: true }).click();
  await expect(layer).toHaveCSS("--music-bg-shadow", "rgb(128, 0, 0)");
});

test("QQ playback falls back after a decoder error and keeps the saved preference", async ({
  page,
}) => {
  await useSignedInFixture(page, "qq");
  const track: Track = {
    id: "qq:UmVjb21tZW5k",
    provider: "qq",
    providerTrackKey: "Recommend",
    title: "音质测试",
    artists: ["歌手"],
    album: null,
    coverUrl: null,
    durationMs: 40000,
    providerData: {},
  };
  let cloud: Versioned<SettingsData> = {
    version: 1,
    data: {
      ...defaultCloudSettings,
      playbackQuality: { qq: "320" },
      player: { ...defaultCloudSettings.player, lyricMotionMode: "pop" },
    },
  };
  await page.route("**/api/v1/me/settings", (route) => {
    if (route.request().method() === "PUT")
      cloud = {
        version: cloud.version + 1,
        data: route.request().postDataJSON().data,
      };
    return route.fulfill({ json: cloud });
  });
  await page.route("**/api/v1/music/membership?provider=qq", (route) =>
    route.fulfill({ json: { tier: "qq-super", checkPerTrack: true } }),
  );
  await page.route("**/api/v1/music/recommendations**", (route) =>
    route.fulfill({
      json: { sections: [{ key: "treasure", items: [track] }] },
    }),
  );
  await page.route("**/api/v1/history/events/**", (route) =>
    route.fulfill({ status: 204 }),
  );
  await page.route("**/api/v1/music/tracks/**/lyrics", (route) =>
    route.fulfill({ json: { lines: [] } }),
  );
  const requests: string[] = [];
  await page.route("**/api/v1/music/tracks/**/source", (route) => {
    const { quality } = route.request().postDataJSON();
    requests.push(quality);
    return route.fulfill({
      json: {
        mediaUrl: "/api/v1/media/audio/" + quality,
        expiresAt: new Date(Date.now() + 120000).toISOString(),
        durationMs: 40000,
        quality,
      },
    });
  });
  await interceptSilentAudio(page);
  await page.route("**/api/v1/media/audio/qq-master", (route) =>
    route.fulfill({ contentType: "audio/flac", body: "invalid sample" }),
  );
  await page.goto("/");
  await page.getByRole("button", { name: "播放歌曲", exact: true }).click();
  const audio = page.locator("audio");
  const position = () =>
    audio.evaluate((node) => (node as HTMLAudioElement).currentTime);
  await expect.poll(position).toBeGreaterThan(0);
  await audio.evaluate((node) => {
    (node as HTMLAudioElement).currentTime = 12;
  });
  await page.getByRole("link", { name: "打开设置" }).click();
  const group = page.getByRole("group", { name: "QQ音乐", exact: true });
  await group.getByRole("radio", { name: "臻品母带" }).check();
  await expect
    .poll(() => requests)
    .toEqual(["320", "qq-master", "qq-lossless"]);
  await expect(audio).toHaveAttribute("src", /qq-lossless$/);
  await expect.poll(position).toBeGreaterThan(11);
  await expect.poll(() => cloud.data?.playbackQuality?.qq).toBe("qq-master");
  await page.getByRole("link", { name: "打开全屏播放器" }).click();
  await expect(page.getByText(/QQ 音乐.*无损/)).toBeVisible();
  await expect(page.getByText("音乐平台暂无这首歌的歌词。")).toBeVisible();
});

test("QQ preview keeps the full track duration when replaying the restored queue", async ({
  page,
}) => {
  await useSignedInFixture(page, "qq");
  const track: Track = {
    id: "qq:MQ",
    provider: "qq",
    providerTrackKey: "1",
    title: "试听测试曲目",
    artists: ["歌手"],
    album: null,
    coverUrl: null,
    durationMs: 180_000,
    providerData: {},
  };
  const durations: number[] = [];
  let events = 0;
  await page.route("**/api/v1/history/events/**", (route) => {
    events++;
    return route.fulfill({ status: 204 });
  });
  await page.route("**/api/v1/music/membership?provider=qq", (route) =>
    route.fulfill({ json: { tier: "none" } }),
  );
  await page.route("**/api/v1/music/recommendations**", (route) =>
    route.fulfill({
      json: { sections: [{ key: "treasure", items: [track] }] },
    }),
  );
  await page.route("**/api/v1/music/tracks/**/lyrics", (route) =>
    route.fulfill({ json: { lines: [] } }),
  );
  await page.route("**/api/v1/music/tracks/**/source", (route) => {
    durations.push(route.request().postDataJSON().track.durationMs);
    return route.fulfill({
      json: {
        mediaUrl: "/api/v1/media/audio/preview",
        expiresAt: new Date(Date.now() + 120_000).toISOString(),
        durationMs: 40_000,
        preview: true,
      },
    });
  });
  await interceptSilentAudio(page);
  await page.goto("/");
  await page.getByRole("button", { name: "播放歌曲", exact: true }).click();
  await page.getByRole("link", { name: "打开全屏播放器" }).click();
  const playing = () =>
    page
      .locator("audio")
      .evaluate((node) => (node as HTMLAudioElement).currentTime);
  await expect.poll(playing).toBeGreaterThan(0.1);
  await expect(page.getByText(/ · 试听$/)).toBeVisible();
  await page.reload();
  await expect(
    page.getByText(track.title, { exact: true }).first(),
  ).toBeVisible();
  await page.getByRole("button", { name: "下一首", exact: true }).click();
  await expect.poll(playing).toBeGreaterThan(0.1);
  expect(durations).toEqual([track.durationMs, track.durationMs]);
  expect(events).toBe(0);
});

test("quality changes resume the same track and a membership downgrade replaces the saved preference", async ({
  page,
}) => {
  const now = Date.now();
  await page.clock.setFixedTime(now);
  await useSignedInFixture(page);
  const track: Track = {
    id: "netease:MTIz",
    provider: "netease",
    providerTrackKey: "123",
    title: "音质切换测试",
    artists: [],
    album: null,
    coverUrl: null,
    durationMs: 40_000,
    providerData: {
      playbackRequirement: "vip",
      playbackMembership: "netease-vip",
    },
  };
  let tier = "netease-svip";
  let cloud: Versioned<SettingsData> = {
    version: 1,
    data: { ...defaultCloudSettings, playbackQuality: { netease: "exhigh" } },
  };
  await page.route("**/api/v1/me/settings", (route) => {
    if (route.request().method() === "GET")
      return route.fulfill({ json: cloud });
    const payload = route.request().postDataJSON() as Versioned<SettingsData>;
    expect(payload.version).toBe(cloud.version);
    cloud = { version: cloud.version + 1, data: payload.data };
    return route.fulfill({ json: cloud });
  });
  await page.route("**/api/v1/music/membership?provider=netease", (route) =>
    route.fulfill({ json: { tier } }),
  );
  await page.route("**/api/v1/music/recommendations**", (route) =>
    route.fulfill({
      json: { sections: [{ key: "treasure", items: [track] }] },
    }),
  );
  await page.route("**/api/v1/history/events/**", (route) =>
    route.fulfill({ status: 204 }),
  );
  await page.route("**/api/v1/music/tracks/**/lyrics", (route) =>
    route.fulfill({ json: { lines: [] } }),
  );
  const requests: string[] = [];
  await page.route("**/api/v1/music/tracks/**/source", (route) => {
    const { quality } = route.request().postDataJSON() as { quality: string };
    requests.push(quality);
    return route.fulfill({
      json: {
        mediaUrl: "/api/v1/media/audio/quality-" + requests.length,
        expiresAt: new Date(Date.now() + 120_000).toISOString(),
        durationMs: 40_000,
        quality: quality === "jymaster" ? "lossless" : quality,
      },
    });
  });
  await interceptSilentAudio(page);
  await page.goto("/");
  const vipLabel = page
    .getByText("黑胶VIP", { exact: true })
    .and(page.getByTitle("完整播放需黑胶VIP"));
  await expect(vipLabel).toBeVisible();
  await page.getByRole("button", { name: "播放歌曲", exact: true }).click();
  const audio = page.locator("audio");
  await expect.poll(() => requests).toEqual(["exhigh"]);
  await expect
    .poll(() =>
      audio.evaluate((node) => (node as HTMLAudioElement).currentTime),
    )
    .toBeGreaterThan(0);
  await audio.evaluate((node) => {
    (node as HTMLAudioElement).currentTime = 12;
  });
  await page.getByRole("link", { name: "打开设置" }).click();
  await expect(
    page.getByText("黑胶SVIP", { exact: true }).first(),
  ).toBeVisible();
  const master = page.getByRole("radio", { name: /超清母带/ });
  await master.check();
  await expect.poll(() => requests).toEqual(["exhigh", "jymaster"]);
  await expect(audio).toHaveAttribute("src", /quality-2$/);
  await expect
    .poll(() =>
      audio.evaluate((node) => (node as HTMLAudioElement).currentTime),
    )
    .toBeGreaterThan(11);
  await expect
    .poll(() => cloud.data?.playbackQuality?.netease)
    .toBe("jymaster");

  await page.getByRole("link", { name: "打开全屏播放器" }).click();
  await expect(page.getByText(/网易云音乐.*无损/)).toBeVisible();
  await expect(vipLabel.filter({ visible: true })).toBeVisible();
  await page.getByRole("button", { name: "退出全屏播放器" }).click();

  tier = "netease-vip";
  await page.clock.setFixedTime(now + 65_000);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(master).toBeDisabled();
  await expect(master).not.toBeChecked();
  await expect(page.getByRole("radio", { name: /高清环绕音/ })).toBeChecked();
  await expect
    .poll(() => cloud.data?.playbackQuality?.netease)
    .toBe("jyeffect");

  tier = "netease-svip";
  await page.clock.setFixedTime(now + 135_000);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(master).toBeEnabled();
  await expect(master).not.toBeChecked();
  await expect
    .poll(() => cloud.data?.playbackQuality?.netease)
    .toBe("jyeffect");
});

test("dragging pop lyrics previews a line and seeks without moving the background page", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await useSignedInFixture(page);
  const track: Track = {
    id: "netease:MTIz",
    provider: "netease",
    providerTrackKey: "123",
    title: "歌词跳转",
    artists: [],
    album: null,
    coverUrl: null,
    durationMs: 40000,
    providerData: {},
  };
  await page.route("**/api/v1/me/settings", (route) =>
    route.fulfill({
      json: {
        version: 1,
        data: {
          ...defaultCloudSettings,
          player: { ...defaultCloudSettings.player, lyricMotionMode: "pop" },
        },
      },
    }),
  );
  await page.route("**/api/v1/music/recommendations**", (route) =>
    route.fulfill({
      json: { sections: [{ key: "treasure", items: [track] }] },
    }),
  );
  await page.route("**/api/v1/history/events/**", (route) =>
    route.fulfill({ status: 204 }),
  );
  await page.route("**/api/v1/music/tracks/**/lyrics", (route) =>
    route.fulfill({
      json: {
        lines: [
          { time: 0, text: "第一行" },
          { time: 12, text: "第二行" },
          { time: 24, text: "第三行" },
        ],
      },
    }),
  );
  await page.route("**/api/v1/music/tracks/**/source", (route) =>
    route.fulfill({
      json: {
        mediaUrl: "/api/v1/media/audio/verse",
        expiresAt: new Date(Date.now() + 120000).toISOString(),
        durationMs: 40000,
      },
    }),
  );
  await interceptSilentAudio(page);
  await page.goto("/");
  await page.getByRole("button", { name: "播放歌曲", exact: true }).click();
  await page.getByRole("link", { name: "打开全屏播放器" }).press("Enter");
  const lyrics = page.getByRole("region", { name: "歌词" });
  await expect(lyrics).toBeInViewport();
  await expect(lyrics).toContainText("第一行");
  const devBadge = page.getByRole("button", { name: "Collapse badge" });
  if (await devBadge.isVisible()) await devBadge.click();
  await page.getByRole("button", { name: "暂停" }).click();
  const background = page.locator("main.auth-entry-content");
  const before = await background.evaluate((element) => element.scrollTop);
  const bounds = await lyrics.boundingBox();
  if (!bounds) throw new Error("Missing lyrics");
  const x = bounds.x + bounds.width / 2,
    y = bounds.y + bounds.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y - 96, { steps: 6 });
  await page.mouse.up();
  await expect(lyrics.getByText("第二行")).toBeVisible();
  expect(await background.evaluate((element) => element.scrollTop)).toBe(
    before,
  );
  await lyrics.getByRole("button", { name: "跳转到当前预览歌词" }).click();
  await expect(
    page.getByRole("slider", { name: "拖动播放进度" }),
  ).toHaveAttribute("aria-valuenow", /^1[2-5]$/);
});

test("recommendation playback persists locally and renews an expired source before seeking", async ({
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
  const oldEndpoints: string[] = [];
  page.on("request", (req) => {
    if (req.url().match(/me\/(?:playback-state|ui-state|library\/tracks)/))
      oldEndpoints.push(req.url());
  });
  await page.route("**/api/v1/history/events/**", (route) =>
    route.fulfill({ status: 204 }),
  );
  await page.route("**/api/v1/music/tracks/**/lyrics", (route) =>
    route.fulfill({ json: { lines: [] } }),
  );
  await page.route("**/api/v1/music/recommendations**", (route) =>
    route.fulfill({
      json: { sections: [{ key: "treasure", items: [track] }] },
    }),
  );
  let sources = 0;
  let release!: () => void;
  const renewal = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/v1/music/tracks/**/source", async (route) => {
    const request = ++sources;
    if (request > 1) await renewal;
    await route.fulfill({
      json: {
        mediaUrl: `/api/v1/media/audio/fixture-${request}`,
        expiresAt: new Date(now + request * 120_000).toISOString(),
        durationMs: 40_000,
      },
    });
  });
  await interceptSilentAudio(page);
  await page.goto("/");
  await page.getByRole("button", { name: "播放歌曲", exact: true }).click();
  const audio = page.locator("audio");
  await expect
    .poll(() =>
      audio.evaluate((node) => (node as HTMLAudioElement).currentTime),
    )
    .toBeGreaterThan(0.1);
  expect(oldEndpoints).toEqual([]);
  expect(sources).toBe(1);

  await page.getByRole("link", { name: "打开全屏播放器" }).click();
  const progress = page.getByRole("slider", { name: "拖动播放进度" });
  await expect(progress).toBeVisible();
  await audio.evaluate((node) =>
    Object.defineProperty(node, "buffered", { get: () => ({ length: 0 }) }),
  );
  await page.clock.setFixedTime(now + 121_000);
  await progress.hover();
  const bounds = await progress.boundingBox();
  if (!bounds) throw new Error("Playback slider is missing");
  const y = bounds.y + bounds.height / 2;
  await page.mouse.move(bounds.x + bounds.width * 0.15, y);
  await page.mouse.down();
  try {
    await expect.poll(() => sources).toBe(2);
    await page.mouse.move(bounds.x + bounds.width * 0.67, y, { steps: 5 });
    await page.mouse.up();
    await expect(progress).toHaveAttribute("aria-valuenow", "27");
  } finally {
    release();
  }
  await expect
    .poll(() =>
      audio.evaluate((node) => {
        const media = node as HTMLAudioElement;
        return media.paused ? 0 : media.currentTime;
      }),
    )
    .toBeGreaterThan(20);
  expect(sources).toBe(2);
});

test("audio download failures explain the proxy error after a source refresh", async ({
  page,
}) => {
  await useSignedInFixture(page);
  const track: Track = {
    id: "netease:MTIz",
    provider: "netease",
    providerTrackKey: "123",
    title: "普通曲目",
    artists: [],
    album: null,
    coverUrl: null,
    durationMs: 40_000,
    providerData: {},
  };
  await page.route("**/api/v1/music/recommendations**", (route) =>
    route.fulfill({
      json: { sections: [{ key: "treasure", items: [track] }] },
    }),
  );
  let sources = 0;
  const message = "平台音频服务器拒绝了这次请求，请重试。";
  await page.route("**/api/v1/music/tracks/**/source", (route) =>
    route.fulfill({
      json: {
        mediaUrl: "/api/v1/media/audio/failing-" + ++sources,
        expiresAt: new Date(Date.now() + 120_000).toISOString(),
        durationMs: 40_000,
      },
    }),
  );
  const ranges: string[] = [];
  await page.route("**/api/v1/media/audio/**", (route) => {
    ranges.push(route.request().headers()["range"] ?? "");
    return route.fulfill({
      status: 502,
      json: { code: "MEDIA_ACCESS_DENIED", message, requestId: "test" },
    });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "播放歌曲", exact: true }).click();
  const notice = page.getByRole("region", { name: "操作提示" });
  await expect(notice.getByText(message)).toBeVisible();
  await expect(notice.getByRole("button", { name: "重试播放" })).toBeVisible();
  expect(sources).toBe(2);
  expect(ranges.at(-1)).toBe("bytes=0-0");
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
    await page.goto("/");
    const banner = page.getByRole("banner");
    const search = banner.getByRole("searchbox", { name: "搜索音乐" });
    const playResult = banner.getByRole("button", { name: "播放歌曲" }).first();
    const provider =
      process.env.PLAYWRIGHT_SEARCH_PROVIDER === "qq" ? "qq" : "netease";
    const keyword = process.env.PLAYWRIGHT_SEARCH_QUERY ?? "音乐";
    if (provider === "qq") {
      await banner.getByRole("combobox", { name: "搜索平台" }).click();
      await banner.getByRole("option", { name: "QQ 音乐" }).click();
    }
    const response = page.waitForResponse((result) => {
      const url = new URL(result.url());
      return (
        url.pathname === "/api/v1/music/search" &&
        url.searchParams.get("provider") === provider &&
        url.searchParams.get("q") === keyword
      );
    });
    await search.fill(keyword);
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

test("duplicate queue positions, unavailable source, keyboard navigation and local sound state", async ({
  page,
}, testInfo) => {
  await useSignedInFixture(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("**/api/v1/music/tracks/**/lyrics", (r) =>
    r.fulfill({ json: { lines: [] } }),
  );
  await page.goto("/profile");
  await expect(page.getByLabel("显示昵称")).toHaveValue("fixture_user");
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const db = indexedDB.open("LunarChant.device", 1);
        db.onupgradeneeded = () => db.result.createObjectStore("snapshots");
        db.onsuccess = () => {
          const tx = db.result.transaction("snapshots", "readwrite");
          const one = {
            id: "netease:MTIz",
            provider: "netease",
            providerTrackKey: "123",
            title: "第一首",
            artists: ["甲"],
            album: null,
            coverUrl: null,
            durationMs: 120000,
            providerData: {},
          };
          const two = {
            ...one,
            id: "kugou:YWJj",
            provider: "kugou",
            providerTrackKey: "abc",
            title: "第二首",
          };
          tx.objectStore("snapshots").put(
            {
              version: 1,
              data: {
                currentTrack: one,
                queue: [one, two, one],
                queueIndex: 2,
                currentTimeMs: 7340,
                volume: 0.4,
                mode: "shuffle",
                muted: true,
              },
            },
            [1, "fe364453-f2ca-474c-b575-07dd6909ad9f", "1", "playback"],
          );
          tx.oncomplete = () => {
            db.result.close();
            resolve();
          };
          tx.onabort = () => reject(tx.error);
        };
      }),
  );
  await page.reload();
  await page.getByRole("link", { name: "打开全屏播放器" }).press("Enter");
  await expect(
    page.getByRole("slider", { name: "拖动播放进度" }),
  ).toHaveAttribute("aria-valuenow", "7");
  await page.getByRole("button", { name: "取消静音" }).click();
  await page.getByRole("button", { name: "打开播放列表" }).click();
  const queue = page.getByRole("complementary", { name: "播放列表" });
  await expect(queue.getByRole("button", { name: "随机" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(
    queue.getByRole("button", { name: /第一首/ }).last(),
  ).toHaveAttribute("aria-current", "true");
  await expect(queue.locator("button[aria-current]")).toHaveCount(1);
  await queue.getByRole("button", { name: /第二首.*未绑定/ }).click();
  const notice = page.getByRole("region", { name: "操作提示" });
  await expect(notice).toContainText("绑定酷狗音乐后即可播放");
  await page.screenshot({
    animations: "disabled",
    path: testInfo.outputPath("queue-notice.png"),
  });
  await page.keyboard.press("Escape");
  await expect(queue).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "打开播放列表" }),
  ).toBeFocused();
  await notice.getByRole("button", { name: "去绑定" }).click();
  await expect(page).toHaveURL(/profile#music-accounts$/);
});

test("notices merge, stay above the mini player and invoke an action once", async ({
  page,
}) => {
  await useSignedInFixture(page);
  await page.goto("/profile");
  const stack = page.getByRole("region", { name: "操作提示" });
  await expect(page.getByLabel("显示昵称")).toHaveValue("fixture_user");
  await page.evaluate(() => {
    for (const message of ["第一条", "第二条", "第三条", "第四条", "第四条"])
      window.dispatchEvent(
        new CustomEvent("lunarchant:notice", {
          detail: {
            message,
            action: {
              label: "撤销",
              run() {
                document.body.dataset.clicks = String(
                  Number(document.body.dataset.clicks || 0) + 1,
                );
              },
            },
          },
        }),
      );
  });
  await expect(stack.getByRole("status")).toHaveCount(3);
  const last = stack.getByRole("status").filter({ hasText: "第四条" });
  await expect(last).toHaveCount(1);
  const mini = await page
    .getByRole("link", { name: "打开全屏播放器" })
    .boundingBox();
  const bounds = await last.boundingBox();
  expect(bounds!.y + bounds!.height).toBeLessThan(mini!.y);
  await last.getByRole("button", { name: "撤销" }).evaluate((button) => {
    (button as HTMLElement).click();
    (button as HTMLElement).click();
  });
  await expect(page.locator("body")).toHaveAttribute("data-clicks", "1");
  await expect(last).toHaveCount(0);
  await stack.getByRole("button", { name: "关闭提示" }).first().press("Enter");
  await expect(stack.getByRole("status")).toHaveCount(1);
});
