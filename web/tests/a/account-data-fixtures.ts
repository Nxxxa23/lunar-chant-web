import { expect, type Page } from "@playwright/test";
import type { PlaybackStateData } from "@/shared/contracts";

export async function interceptAccountData(page: Page) {
  await page.route(
    /\/api\/v1\/(?:me\/(?:profile|settings)|history(?:\/summary)?)(?:\?|$)/,
    async (route) => {
      const request = route.request();
      const method = request.method();
      const { pathname } = new URL(request.url());
      if (method !== "GET") return route.fallback();
      const headers = request.headers();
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

export async function localPlayback(page: Page) {
  return page.evaluate(
    () =>
      new Promise<PlaybackStateData | null>((resolve, reject) => {
        const db = indexedDB.open("LunarChant.device", 1);
        db.onsuccess = () => {
          const req = db.result
            .transaction("snapshots")
            .objectStore("snapshots")
            .get([1, "fe364453-f2ca-474c-b575-07dd6909ad9f", "1", "playback"]);
          req.onsuccess = () => {
            db.result.close();
            resolve(req.result?.data ?? null);
          };
          req.onerror = () => reject(req.error);
        };
        db.onerror = () => reject(db.error);
      }),
  );
}

export async function interceptSilentAudio(page: Page) {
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
}
