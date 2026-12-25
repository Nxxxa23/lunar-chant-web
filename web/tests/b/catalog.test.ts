import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import {
  lyrics,
  recommendations,
  resolveSource,
  search,
  searchPage,
} from "../../src/server/platform/catalog";
import {
  fromProviderTrack,
  toViewTrack,
  trackId,
} from "../../src/shared/lib/trackContract";

const netease = createRequire(import.meta.url)(
  "@neteasecloudmusicapienhanced/api",
);

test("Netease recommendations use the local adapter when no gateway is configured", async (t) => {
  const cookie = "MUSIC_U=fixture";
  const dailySongs = Array.from({ length: 24 }, (_, index) => ({
    id: index + 1,
    name: `Daily ${index + 1}`,
  }));
  const daily = t.mock.method(netease, "recommend_songs", async () => ({
    body: { code: 200, data: { dailySongs } },
  }));
  const more = t.mock.method(netease, "personalized_newsong", async () => ({
    body: { code: 200, result: [] },
  }));
  const top = t.mock.method(netease, "top_song", async () => ({
    body: { code: 200, data: [{ id: 25, name: "New release" }] },
  }));
  const gateway = t.mock.method(
    globalThis,
    "fetch",
    async () => new Response(null, { status: 521 }),
  );

  const result = await recommendations({
    provider: "netease",
    credential: cookie,
  });

  assert.deepEqual(daily.mock.calls[0]?.arguments, [{ cookie }]);
  assert.deepEqual(more.mock.calls[0]?.arguments, [{ limit: 30, cookie }]);
  assert.deepEqual(top.mock.calls[0]?.arguments, [{ type: 0, cookie }]);
  assert.equal(gateway.mock.callCount(), 0);
  assert.deepEqual(
    result.sections.map(({ key, items }) => [key, items.length]),
    [
      ["vip", 12],
      ["private", 12],
      ["treasure", 1],
      ["trend", 0],
    ],
  );
  assert.equal(result.sections[2]?.items[0]?.title, "New release");
});

test("Netease playback resolves a recommended song without the default gateway", async (t) => {
  const credential = "MUSIC_U=fixture";
  const url = "http://m8.music.126.net/sample.mp3";
  const songUrl = t.mock.method(netease, "song_url", async () => ({
    body: { code: 200, data: [{ id: 123, url }] },
  }));
  const gateway = t.mock.method(
    globalThis,
    "fetch",
    async () => new Response(null, { status: 521 }),
  );
  const track = fromProviderTrack("netease", {
    id: "netease:123",
    source: "netease",
    neteaseId: "123",
    title: "Discovery track",
    artist: "Discovery artist",
    album: "Discovery album",
    coverUrl: null,
    duration: 24,
  });
  assert.ok(track);

  const source = await resolveSource({
    provider: "netease",
    credential,
    track,
  });

  assert.deepEqual(songUrl.mock.calls[0]?.arguments, [
    { id: "123", br: 320000, cookie: credential },
  ]);
  assert.equal(gateway.mock.callCount(), 0);
  assert.equal(source.url, url);
  assert.equal(source.durationMs, 24_000);
});

test("Netease lyrics load without the default gateway", async (t) => {
  const credential = "MUSIC_U=fixture";
  const requestLyrics = t.mock.method(netease, "lyric_new", async () => ({
    body: { code: 200, lrc: { lyric: "[00:12.50]First line" } },
  }));
  const gateway = t.mock.method(
    globalThis,
    "fetch",
    async () => new Response(null, { status: 521 }),
  );
  const result = await lyrics({
    provider: "netease",
    credential,
    track: {
      id: trackId("netease", "123"),
      provider: "netease",
      providerTrackKey: "123",
      title: "Fixture track",
      artists: [],
      album: null,
      coverUrl: null,
      durationMs: null,
      providerData: {},
    },
  });

  assert.deepEqual(requestLyrics.mock.calls[0]?.arguments, [
    { id: "123", cookie: credential },
  ]);
  assert.equal(gateway.mock.callCount(), 0);
  assert.equal(result.lines[0]?.time, 12.5);
  assert.equal(result.lines[0]?.text, "First line");
});

test("Netease search sends pagination to the adapter and distinguishes empty results from an outage", async (t) => {
  const request = {
    provider: "netease",
    credential: "MUSIC_U=fixture",
    q: "测试",
    limit: 1,
  } as const;
  const cloud = t.mock.method(netease, "cloudsearch", async () => ({
    body: { code: 200, result: { songs: [{ id: 1, name: "测试" }] } },
  }));
  const legacy = t.mock.method(netease, "search", async () => ({
    body: { code: 200, result: { songCount: 0 } },
  }));
  const result = await search(request);
  assert.equal(result.items[0]?.title, "测试");
  assert.ok(result.nextCursor);
  assert.deepEqual(cloud.mock.calls[0]?.arguments, [
    { keywords: "测试", limit: 1, offset: 0, cookie: request.credential },
  ]);
  assert.equal(legacy.mock.callCount(), 0);

  const fail = async () => {
    throw { status: 521 };
  };
  cloud.mock.mockImplementation(fail);
  assert.deepEqual(await search({ ...request, cursor: result.nextCursor }), {
    items: [],
    nextCursor: null,
  });
  assert.deepEqual(legacy.mock.calls[0]?.arguments, [
    { keywords: "测试", limit: 1, offset: 1, cookie: request.credential },
  ]);
  legacy.mock.mockImplementation(fail);
  await assert.rejects(search(request), { code: "UPSTREAM_UNAVAILABLE" });
});

test("canonical track ids preserve QQ case and normalize Kugou hash", () => {
  assert.equal(trackId("netease", "123"), "netease:MTIz");
  assert.equal(trackId("kugou", " AbC "), "kugou:YWJj");
  assert.notEqual(trackId("qq", "aBc"), trackId("qq", "abc"));
});

test("Kugou provider data carries mixSongId and excludes the playlist file id", () => {
  const result = fromProviderTrack("kugou", {
    id: "desktop",
    source: "kugou",
    title: "示例",
    artist: "甲 / 乙",
    album: "",
    coverUrl: null,
    duration: 12.5,
    kugouHash: "ABC",
    kugouMixSongId: "101",
    kugouFileId: "entry-1",
  });
  assert.ok(result);
  assert.equal(result.durationMs, 12500);
  assert.deepEqual(result.providerData, { mixSongId: "101" });
  assert.equal(toViewTrack(result).artist, "甲 / 乙");
  assert.equal(toViewTrack(result).duration, 12.5);
});

test("search cursors are tied to their query and page size", () => {
  const cursor = Buffer.from(
    JSON.stringify({ q: "示例", limit: 20, page: 2 }),
  ).toString("base64url");
  assert.equal(searchPage("示例", 20, cursor), 2);
  assert.throws(() => searchPage("示例", 10, cursor));
  assert.throws(() => searchPage("其他", 20, cursor));
});
