import { expect, test, type Page } from "@playwright/test";
import { interceptAccountData } from "./account-data-fixtures";
import type {
  AccountSummary,
  PlaybackStateData,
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
  return tracks.map((track) => ({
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

async function interceptFavorites(
  page: Page,
  tracks: Track[],
  initial: Playlist[],
) {
  const state = { playlists: initial, favorites: [] as string[] };
  await interceptAccountData(page);
  await page.route("**/api/v1/music/recommendations", (route) =>
    route.fulfill({ json: { sections: [] } }),
  );
  await page.route(
    /\/api\/v1\/(?:session|favorites|me\/library|playlists)$/,
    async (route) => {
      if (route.request().method() !== "GET") return route.fallback();
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith("/session"))
        return route.fulfill({
          json: {
            user: { id: "1", username: "fixture_user" },
            bindingRevision: 1,
            activeAccount: account,
            accounts: [account],
            revision: 5,
          },
        });
      expect(route.request().headers()["x-account-id"]).toBe(account.id);
      expect(route.request().headers()["x-session-revision"]).toBe("5");
      if (path.endsWith("/favorites"))
        return route.fulfill({ json: { trackIds: state.favorites } });
      return route.fulfill({
        json: { items: path.endsWith("/library") ? tracks : state.playlists },
      });
    },
  );
  return state;
}

test("create with songs in library order, keep the created playlist after a partial failure, then retry only the failed item", async ({
  page,
}) => {
  const first = song("1", "已入库第一首");
  const second = song("2", "已入库第二首");
  const state = await interceptFavorites(page, [first, second], []);
  let creates = 0;
  let additions = 0;
  await page.route("**/api/v1/playlists", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    creates++;
    expect(route.request().postDataJSON()).toEqual({
      title: "新建歌单",
      tracks: [first, second],
    });
    state.playlists = [playlist("77", "新建歌单", [first])];
    await route.fulfill({
      status: 201,
      json: {
        playlist: state.playlists[0],
        itemResults: [
          { trackId: first.id, present: true },
          {
            trackId: second.id,
            present: false,
            errorCode: "UPSTREAM_UNAVAILABLE",
          },
        ],
      },
    });
  });
  await page.route("**/api/v1/playlists/77/tracks/*", async (route) => {
    const { present, track } = route.request().postDataJSON();
    expect(track).toEqual(second);
    expect(route.request().headers()["x-session-revision"]).toBe("5");
    if (present && ++additions === 1) {
      await route.fulfill({
        status: 409,
        json: {
          code: "PLAYLIST_STATE_UNKNOWN",
          message: "请先同步歌单再重试",
          requestId: "fixture",
        },
      });
      return;
    }
    state.playlists = [
      playlist("77", "新建歌单", present ? [first, second] : [first]),
    ];
    await route.fulfill({ json: { present, playlist: state.playlists[0] } });
  });
  let deletes = 0;
  await page.route("**/api/v1/playlists/77", async (route) => {
    expect(route.request().method()).toBe("DELETE");
    deletes++;
    state.playlists = [];
    await route.fulfill({ status: 204 });
  });

  await page.goto("/favorites");
  await page.getByRole("button", { name: /新建歌单/ }).click();
  const create = page.getByRole("dialog", { name: "新建歌单" });
  const search = create.getByPlaceholder("搜索歌曲");
  await search.fill(second.title);
  await expect(create.getByRole("button", { name: /第一首/ })).toHaveCount(0);
  await create.getByRole("button", { name: /第二首/ }).click();
  await search.fill("");
  await create.getByRole("button", { name: /第一首/ }).click();
  await create.getByRole("button", { name: "创建歌单" }).click();

  const add = page.getByRole("dialog", { name: "添加歌曲" });
  await expect(add.getByRole("alert")).toContainText("歌单已创建");
  await expect(
    add.getByRole("button", { name: /第二首/, pressed: true }),
  ).toBeVisible();
  await expect(
    add.getByRole("button", { name: /第一首/, pressed: false }),
  ).toBeVisible();
  await add.getByRole("button", { name: "添加到歌单" }).click();
  await expect(add.getByRole("alert")).toContainText("请先同步歌单再重试");
  await add.getByRole("button", { name: "添加到歌单" }).click();
  await expect(add).toHaveCount(0);
  await expect(page.getByText("2 首歌曲")).toBeVisible();
  expect(creates).toBe(1);

  await page.getByRole("button", { name: "返回歌单" }).click();
  await page.reload();
  await page.getByRole("button", { name: /新建歌单 2 首歌曲/ }).click();
  await page
    .getByRole("button", { name: /第二首/ })
    .getByRole("button", { name: "删除歌曲" })
    .click();
  await expect(page.getByText("1 首歌曲")).toBeVisible();
  await page.getByRole("button", { name: "返回歌单" }).click();
  page.once("dialog", (dialog) => dialog.dismiss());
  await page.getByRole("button", { name: "删除歌单" }).click();
  expect(deletes).toBe(0);
  page.once("dialog", async (dialog) => {
    expect(dialog.message()).toContain("确定删除歌单「新建歌单」吗");
    await dialog.accept();
  });
  await page.getByRole("button", { name: "删除歌单" }).click();
  await expect(page.getByRole("button", { name: "删除歌单" })).toHaveCount(0);
  expect(deletes).toBe(1);
});

test("filter before paging and play the full ordered playlist, including repeated members", async ({
  page,
}) => {
  const tracks = Array.from({ length: 122 }, (_, index) =>
    song(String(index + 1)),
  );
  const hiddenTrack = tracks.at(-1)!;
  const ordered = [...tracks, tracks[0]];
  const initial = playlist("88", "分段歌单", ordered);
  await interceptFavorites(page, tracks, [initial]);
  let fail = true;
  await page.route("**/api/v1/music/tracks/*/source", async (route) => {
    expect(route.request().postDataJSON()).toEqual({ track: hiddenTrack });
    if (fail) {
      fail = false;
      return route.fulfill({
        status: 502,
        json: {
          code: "UPSTREAM_UNAVAILABLE",
          message: "音源暂不可用",
          requestId: "fixture",
        },
      });
    }
    return route.fulfill({
      json: {
        url: "/api/v1/media/fixture",
        durationMs: hiddenTrack.durationMs,
        expiresAt: "2099-01-01T00:00:00Z",
      },
    });
  });
  await page.route("**/api/v1/me/library/tracks/*", (route) =>
    route.fulfill({ json: hiddenTrack }),
  );
  await page.route("**/api/v1/me/playback-state", (route) =>
    route.fulfill({ json: { version: 1, data: null } }),
  );

  await page.goto("/favorites");
  await page.getByRole("button", { name: /分段歌单/ }).click();
  const play = page.getByRole("button", { name: "Play track", exact: true });
  await expect(play).toHaveCount(120);
  await page.getByRole("button", { name: "加载", exact: true }).click();
  await expect(play).toHaveCount(123);
  const filter = page.getByPlaceholder("筛选歌曲");
  await filter.fill(hiddenTrack.title);
  await expect(play).toHaveCount(1);
  await play.click();
  await expect(
    page.getByRole("alert").filter({ hasText: "音源暂不可用" }),
  ).toBeVisible();
  const playback = page.waitForRequest(
    (request) =>
      request.url().endsWith("/me/playback-state") &&
      request.method() === "PUT",
  );
  await play.click();
  const { data } = (await playback).postDataJSON() as {
    data: PlaybackStateData;
  };
  expect(data.currentTrack?.id).toBe(hiddenTrack.id);
  expect(data.queue.map(({ id }) => id)).toEqual(ordered.map(({ id }) => id));
  await expect(page.locator(".music-row-selected-jelly")).toHaveCount(1);
  await filter.fill("");
  await expect(play).toHaveCount(120);
});

test("restore detail and list scroll positions and keep the selected playlist on sync", async ({
  page,
}) => {
  const tracks = Array.from({ length: 36 }, (_, index) =>
    song(String(index + 1)),
  );
  const lists = [
    playlist("1", "滚动歌单", tracks),
    ...Array.from({ length: 25 }, (_, index) =>
      playlist(String(index + 2), `其他歌单 ${index + 1}`),
    ),
  ];
  const state = await interceptFavorites(page, tracks, lists);
  let syncs = 0;
  let uiState: { version: number; data: unknown } = { version: 0, data: null };
  await page.route("**/api/v1/me/ui-state", (route) => {
    if (route.request().method() === "PUT") {
      uiState = {
        version: uiState.version + 1,
        data: route.request().postDataJSON().data,
      };
    }
    return route.fulfill({ json: uiState });
  });
  await page.route("**/api/v1/playlists/sync", async (route) => {
    if (++syncs === 1)
      return route.fulfill({
        status: 502,
        json: {
          code: "UPSTREAM_UNAVAILABLE",
          message: "暂时无法同步",
          requestId: "fixture",
        },
      });
    if (syncs === 3) state.playlists = [];
    return route.fulfill({
      json: { items: state.playlists, favoriteTrackIds: [], syncedAt },
    });
  });

  await page.goto("/favorites");
  const main = page.locator("main");
  const scrollTop = () => main.evaluate((element) => element.scrollTop);
  const setScrollTop = (top: number) =>
    main.evaluate((element, y) => {
      element.scrollTop = y;
    }, top);
  const card = page.getByRole("button", { name: /滚动歌单/ });
  const sync = page.getByRole("button", { name: "同步网易云歌单" });
  await expect(card).toBeVisible();
  await setScrollTop(140);
  await expect.poll(scrollTop).toBe(140);
  await card.click();
  await expect.poll(scrollTop).toBe(0);
  await setScrollTop(380);
  await page.getByRole("button", { name: "返回歌单" }).click();
  await expect.poll(scrollTop).toBe(140);
  await card.click();
  await expect.poll(scrollTop).toBe(380);
  await sync.click();
  await expect(
    page.getByRole("alert").filter({ hasText: "暂时无法同步" }),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "滚动歌单" })).toBeVisible();
  await sync.click();
  await expect(page.getByRole("status")).toContainText("26 个歌单，36 首歌曲");
  await expect(page.getByPlaceholder("筛选歌曲")).toBeVisible();
  await sync.click();
  await expect(page.getByRole("status")).toContainText(
    "当前账号没有返回远程歌单",
  );
  await expect(page.getByPlaceholder("筛选歌曲")).toHaveCount(0);
});
