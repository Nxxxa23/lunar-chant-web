import { expect, test, type Page } from "@playwright/test";
import sample from "./http.json";
import type { SessionView, Track } from "@/shared/contracts";

const first = { ...sample.track, title: "晴天" } as Track;
const second = {
  ...sample.kugouMember.track,
  title: "青花瓷",
  durationMs: 120000,
} as Track;
const original = sample.accountSession as SessionView;

async function setup(page: Page, session: () => SessionView, index = 0) {
  const requests: string[] = [];
  await page.route("**/api/v1/**", async (route) => {
    const path = decodeURIComponent(
      new URL(route.request().url()).pathname.slice(8),
    );
    if (path === "session") return route.fulfill({ json: session() });
    if (path === "me/profile")
      return route.fulfill({
        json: {
          accountId: session().user!.id,
          nickname: "月下听歌",
          avatarUrl: null,
          avatarAssetId: null,
        },
      });
    if (path.startsWith("music/tracks/") && path.endsWith("/source")) {
      const id = path.split("/")[2];
      requests.push(id);
      return route.fulfill({
        json: {
          mediaUrl: "/" + id.split(":")[0] + "-sample.wav",
          expiresAt: new Date(Date.now() + 120000).toISOString(),
          durationMs: 120000,
        },
      });
    }
    if (path === "app/version") return route.fallback();
    if (path === "history/summary")
      return route.fulfill({
        json: { listenedMs: 0, playCount: 0, topTracks: [], days: [] },
      });
    if (path.startsWith("history/events/"))
      return route.fulfill({ status: 204 });
    return route.fulfill({
      json: {
        trackIds: [],
        items: [],
        sections: [],
        lines: [],
        nextCursor: null,
        version: 0,
        data: null,
      },
    });
  });
  const wav = Buffer.alloc(44 + 120 * 16000);
  wav.write("RIFF");
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8000, 24);
  wav.writeUInt32LE(16000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(wav.length - 44, 40);
  await page.route("**/*-sample.wav", (r) => {
    const start = Number(
      /^bytes=(\d+)-/.exec(r.request().headers().range ?? "")?.[1] ?? 0,
    );
    return r.fulfill({
      status: 206,
      contentType: "audio/wav",
      headers: {
        "Accept-Ranges": "bytes",
        "Content-Range":
          "bytes " + start + "-" + (wav.length - 1) + "/" + wav.length,
      },
      body: wav.subarray(start),
    });
  });
  await page.goto("/settings");
  await expect(page.getByRole("button", { name: "重置设置" })).toBeEnabled();
  await page.evaluate(
    async ({ user, queue, index }) => {
      const db = await new Promise<IDBDatabase>((resolve) => {
        const r = indexedDB.open("LunarChant.device");
        r.onsuccess = () => resolve(r.result);
      });
      const tx = db.transaction("snapshots", "readwrite");
      tx.objectStore("snapshots").put(
        {
          version: 1,
          data: {
            queue,
            currentTrack: queue[index],
            queueIndex: index,
            currentTimeMs: 12700,
            volume: 0.6,
            mode: "sequence",
            muted: true,
          },
        },
        [1, user!.storageKey, user!.id, "playback"],
      );
      await new Promise<void>((resolve) => (tx.oncomplete = () => resolve()));
      db.close();
    },
    { user: original.user, queue: [first, second, first], index },
  );
  await page.goto("/player");
  return requests;
}
async function position(page: Page) {
  return page.evaluate(async (user) => {
    const db = await new Promise<IDBDatabase>((resolve) => {
      const r = indexedDB.open("LunarChant.device");
      r.onsuccess = () => resolve(r.result);
    });
    const r = db
      .transaction("snapshots")
      .objectStore("snapshots")
      .get([1, user!.storageKey, user!.id, "playback"]);
    const value = await new Promise<number>(
      (resolve) => (r.onsuccess = () => resolve(r.result.data.queueIndex)),
    );
    db.close();
    return value;
  }, original.user);
}

test("restores paused per device, changes providers and tracks the second occurrence", async ({
  page,
  browser,
  baseURL,
}) => {
  let session = original;
  const requests = await setup(page, () => session);
  const other = await browser.newPage({ baseURL });
  try {
    await setup(other, () => original, 1);
    const click = (name: string) =>
      page.getByRole("button", { name, exact: true }).click();
    await expect(page.locator("audio")).toHaveJSProperty("muted", true);
    await expect(page.locator("audio")).toHaveJSProperty("paused", true);
    expect(requests).toHaveLength(0);
    await click("播放");
    await expect
      .poll(() =>
        page
          .locator("audio")
          .evaluate((n) => (n as HTMLAudioElement).currentTime),
      )
      .toBeGreaterThan(12);
    await click("下一首");
    await expect.poll(() => requests.at(-1)).toBe(second.id);
    await click("下一首");
    await expect(page.locator("audio")).toHaveAttribute(
      "src",
      "/netease-sample.wav",
    );
    await click("暂停");
    await expect.poll(() => position(page)).toBe(2);
    await page.reload();
    await expect(page.locator("audio")).toHaveJSProperty("muted", true);
    await expect(page.locator("audio")).toHaveJSProperty("paused", true);
    expect(await position(other)).toBe(1);
    session = { ...original, accounts: [original.accounts[0]] };
    await page.reload();
    await expect(page.locator("audio")).toHaveJSProperty("muted", true);
    await click("上一首");
    await expect.poll(() => position(page)).toBe(0);
    session = { ...original, accounts: [] };
    await page.reload();
    await expect(page.locator("audio")).toHaveJSProperty("muted", true);
    await click("播放");
    await expect(
      page.getByRole("button", { name: "去绑定", exact: true }),
    ).toBeVisible();
    await click("去绑定");
    await expect(page).toHaveURL(/profile#music-accounts/);
  } finally {
    await other.close();
  }
});

test("a stale tab cannot replace a newer queue and users never share device records", async ({
  page,
  context,
}) => {
  let session = original;
  await setup(page, () => session);
  await expect(page.locator("audio")).toHaveJSProperty("muted", true);
  const old = await context.newPage();
  await old.route("**/api/v1/**", (r) => {
    const path = new URL(r.request().url()).pathname;
    const json = path.endsWith("/session")
      ? session
      : path.endsWith("/profile")
        ? { accountId: session.user!.id }
        : path.endsWith("/summary")
          ? { days: [], topTracks: [], listenedMs: 0, playCount: 0 }
          : { items: [], trackIds: [], lines: [], version: 0, data: null };
    return r.fulfill({ json });
  });
  await old.goto("/player");
  await expect(old.locator("audio")).toHaveJSProperty("muted", true);
  await page.getByRole("button", { name: "下一首" }).click();
  await expect.poll(() => position(page)).toBe(1);
  await old.getByRole("button", { name: "取消静音" }).click();
  await expect(old.getByText(/本机播放状态未保存/)).toBeVisible();
  expect(await position(old)).toBe(1);
  await old.close();
  session = {
    ...original,
    user: { id: "2", username: "other", storageKey: "other" },
    revision: 7,
    accounts: [],
  };
  await page.reload();
  await expect(
    page.getByRole("button", { name: "打开播放列表" }),
  ).toBeVisible();
  await expect(page.locator("audio")).toHaveJSProperty("muted", false);
  await expect(page.getByText("晴天", { exact: true })).toHaveCount(0);
  session = original;
  await page.reload();
  await expect(page.locator("audio")).toHaveJSProperty("muted", true);
  expect(await position(page)).toBe(1);
});
