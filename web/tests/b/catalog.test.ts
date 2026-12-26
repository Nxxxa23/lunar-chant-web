import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import {
  lyrics,
  recommendations,
  resolveSource,
  search,
} from "../../src/server/platform/catalog";
import {
  fromProviderTrack,
  toViewTrack,
  trackPlaybackRequirement,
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
    body: { code: 200, data: { dailySongs, privileges: [{ id: 1, fee: 1 }] } },
  }));
  const more = t.mock.method(netease, "personalized_newsong", async () => ({
    body: { code: 200, result: [] },
  }));
  const top = t.mock.method(netease, "top_song", async () => ({
    body: { code: 200, data: [{ id: 25, name: "New release", fee: 0 }] },
  }));
  const detail = t.mock.method(netease, "song_detail", async () => ({
    body: {
      code: 200,
      privileges: [{ id: 2, fee: 1, message: "完整播放需要黑胶VIP" }],
    },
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
  assert.equal(trackPlaybackRequirement(result.sections[0].items[0]), "vip");
  assert.equal(
    result.sections[0].items[1].providerData.playbackMembership,
    "netease-vip",
  );
  assert.equal(detail.mock.callCount(), 1);
  assert.ok(
    !String((detail.mock.calls[0].arguments[0] as { ids: string }).ids)
      .split(",")
      .includes("1"),
  );
});

test("Netease playback resolves a recommended song without the default gateway", async (t) => {
  const credential = "MUSIC_U=fixture";
  const url = "http://m8.music.126.net/sample.mp3";
  const songUrl = t.mock.method(
    netease,
    "song_url",
    async ({ br }: { br: number }) => ({
      body: { code: 200, data: [{ id: 123, url, br }] },
    }),
  );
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

  const standard = await resolveSource({
    provider: "netease",
    credential,
    track,
    quality: "standard",
  });
  assert.deepEqual(songUrl.mock.calls[1]?.arguments, [
    { id: "123", br: 128000, cookie: credential },
  ]);
  assert.equal(standard.url, url);
  assert.equal(standard.quality, "standard");
});

test("search preserves confirmed playback requirements and ignores paid sound quality", async (t) => {
  t.mock.method(netease, "cloudsearch", async () => ({
    body: {
      code: 200,
      result: {
        songs: [1, 8, 4, undefined].map((fee, i) => ({
          id: i + 1,
          name: "Song " + i,
          fee,
        })),
      },
    },
  }));
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({
      status: 1,
      data: {
        lists: [
          { PayType: 3, AlbumPrivilege: 10 },
          { PayType: 0, AlbumPrivilege: 0 },
          { PayType: 3 },
        ].map((rights, i) => ({
          FileHash: "hash" + i,
          FileName: "Artist - Song " + i,
          ...rights,
        })),
      },
    }),
  );

  for (const [provider, requirements] of [
    ["netease", ["vip", undefined, "purchase", undefined]],
    ["kugou", ["vip", undefined, undefined]],
  ] as const) {
    const { items } = await search({ provider, q: "Song" });
    assert.deepEqual(items.map(trackPlaybackRequirement), requirements);
    assert.deepEqual(
      items
        .map((track) => fromProviderTrack(provider, toViewTrack(track)))
        .map((track) => track && trackPlaybackRequirement(track)),
      requirements,
    );
  }
});

test("NetEase falls back to the highest complete stream below the requested quality", async (t) => {
  const mp3 = "https://m8.music.126.net/full.mp3";
  const songByLevel = t.mock.method(netease, "song_url_v1", async () => ({
    body: {
      code: 200,
      data: [
        {
          url: "https://m8.music.126.net/preview.flac",
          level: "lossless",
          freeTrialInfo: { start: 0, end: 30 },
        },
      ],
    },
  }));
  const songByBitrate = t.mock.method(netease, "song_url", async () => ({
    body: { code: 200, data: [{ url: mp3, br: 320000 }] },
  }));
  const track = {
    id: trackId("netease", "123"),
    provider: "netease" as const,
    providerTrackKey: "123",
    title: "Fixture quality",
    artists: [],
    album: null,
    coverUrl: null,
    durationMs: null,
    providerData: {},
  };
  const credential = "MUSIC_U=fixture";
  const play = () =>
    resolveSource({
      provider: "netease",
      credential,
      track,
      quality: "lossless",
    });

  const source = await play();
  assert.deepEqual(songByLevel.mock.calls[0]?.arguments, [
    { id: "123", level: "lossless", cookie: credential },
  ]);
  assert.deepEqual(songByBitrate.mock.calls[0]?.arguments, [
    { id: "123", br: 320000, cookie: credential },
  ]);
  assert.equal(source.url, mp3);
  assert.equal(source.quality, "exhigh");

  songByLevel.mock.mockImplementationOnce(async () => {
    throw new Error("Advanced quality endpoint unavailable");
  });
  assert.equal((await play()).url, mp3);
});

test("NetEase distinguishes missing member rights from unavailable sources and keeps playable URLs", async (t) => {
  const track = {
    id: trackId("netease", "123"),
    provider: "netease" as const,
    providerTrackKey: "123",
    title: "Fixture track",
    artists: [],
    album: null,
    coverUrl: null,
    durationMs: null,
    providerData: {},
  };
  let song: object = { url: null, fee: 1 };
  const source = t.mock.method(netease, "song_url", async () => ({
    body: { code: 200, data: [song] },
  }));
  const play = (neteaseVip: boolean) =>
    resolveSource({
      provider: "netease",
      credential: "MUSIC_U=fixture",
      track,
      neteaseVip,
    });

  await assert.rejects(play(false), {
    code: "TRACK_VIP_REQUIRED",
    status: 403,
  });
  await assert.rejects(play(true), { code: "SOURCE_NOT_FOUND", status: 404 });
  song = { url: null, fee: 4 };
  await assert.rejects(play(true), { code: "TRACK_PURCHASE_REQUIRED" });
  song = { url: null, fee: 4, payed: 1 };
  await assert.rejects(play(false), { code: "SOURCE_NOT_FOUND" });
  song = { url: null, fee: 1, privilege: { toast: true } };
  await assert.rejects(play(false), { code: "TRACK_REGION_RESTRICTED" });
  song = { url: null, fee: 8 };
  track.providerData = { playbackRequirement: "vip" };
  await assert.rejects(play(false), { code: "SOURCE_NOT_FOUND" });

  const url = "https://m8.music.126.net/preview.mp3";
  song = { url, fee: 1, freeTrialInfo: { start: 0, end: 30 } };
  assert.equal((await play(false)).url, url);
  source.mock.mockImplementationOnce(async () => {
    throw { status: 403, body: { code: 403, msg: "当前地区无法播放" } };
  });
  await assert.rejects(play(false), { code: "TRACK_REGION_RESTRICTED" });
});

test("Kugou separates missing addresses, member rights, and explicit copyright restrictions", async (t) => {
  const track = fromProviderTrack("kugou", {
    id: "kugou:hash",
    title: "Fixture track",
    artist: "Artist",
    album: "Album",
    coverUrl: null,
    duration: 24,
    kugouHash: "hash",
    kugouMixSongId: "123",
    playbackRequirement: "vip",
  });
  assert.ok(track);
  let body: object = { status: 1, url: [] };
  t.mock.method(globalThis, "fetch", async () => Response.json(body));
  const play = (item = track, credential = "token=fixture; userid=123") =>
    resolveSource({
      provider: "kugou",
      credential,
      track: item,
    });
  await assert.rejects(play(), { code: "TRACK_VIP_REQUIRED", status: 403 });
  body = { status: 1, url: [], PayType: 0, AlbumPrivilege: 0 };
  await assert.rejects(play(), { code: "SOURCE_NOT_FOUND", status: 404 });
  body = { status: 2 };
  await assert.rejects(play(), { code: "TRACK_VIP_REQUIRED", status: 403 });
  await assert.rejects(play({ ...track, providerData: {} }), {
    code: "TRACK_ACCESS_RESTRICTED",
    status: 403,
  });
  await assert.rejects(play(track, "token=fixture; userid=123; vip_type=6"), {
    code: "TRACK_ACCESS_RESTRICTED",
    status: 403,
  });
  body = { status: 2, data: { audio_info: { pay_type: 0, privilege: "0" } } };
  await assert.rejects(play(), {
    code: "TRACK_ACCESS_RESTRICTED",
    status: 403,
  });
  body = { status: 2, data: { audio_info: { pay_type: 3, privilege: "10" } } };
  await assert.rejects(play({ ...track, providerData: {} }), {
    code: "TRACK_VIP_REQUIRED",
    status: 403,
  });
  body = { status: 2, errcode: 20028 };
  await assert.rejects(play(), { code: "PLATFORM_VERIFICATION_REQUIRED" });
  body = { status: 3 };
  await assert.rejects(play(), {
    code: "TRACK_ACCESS_RESTRICTED",
    status: 403,
  });
  body = { status: 1, errcode: 82007 };
  await assert.rejects(play(), { code: "SOURCE_NOT_FOUND", status: 404 });
  body = { status: 0, errcode: 403, error: "因版权限制，无法播放" };
  await assert.rejects(play(), {
    code: "TRACK_COPYRIGHT_RESTRICTED",
    status: 403,
  });
  const primary = "https://first.kugou.com/song.mp3";
  const backup = "https://backup.kugou.com/song.mp3";
  body = { status: 1, url: [primary, backup], backup_url: [backup] };
  const source = await play();
  assert.equal(source.url, primary);
  assert.deepEqual(source.backupUrls, [backup]);
});

test("a failed Kugou lyric request remains distinguishable from an empty result", async (t) => {
  const track = fromProviderTrack("kugou", {
    id: "kugou:lyric",
    source: "kugou",
    title: "Fixture lyric",
    artist: "Artist",
    album: "Album",
    coverUrl: null,
    duration: 24,
    kugouHash: "lyric",
  });
  assert.ok(track);
  const request = {
    provider: "kugou",
    credential: "token=fixture; userid=123",
    track,
  } as const;
  const fetch = t.mock.method(
    globalThis,
    "fetch",
    async () => new Response(null, { status: 503 }),
  );
  await assert.rejects(lyrics(request), {
    code: "UPSTREAM_UNAVAILABLE",
    details: {
      upstreamStatus: 503,
      operation: "kugou-lyrics-search",
      provider: "kugou",
      upstreamCode: undefined,
      upstreamState: undefined,
    },
  });
  fetch.mock.mockImplementation(async () =>
    Response.json({ status: 200, candidates: [] }),
  );
  assert.deepEqual(await lyrics(request), { lines: [] });
});

test("Kugou recommendations keep successful sections and expose a failed section", async (t) => {
  t.mock.method(globalThis, "fetch", async (input: URL) => {
    if (input.searchParams.get("card_id") === "3006") {
      return Response.json({ status: 0, errcode: 20028 });
    }
    return Response.json({
      status: 1,
      data: {
        list: [
          {
            hash: "kugou-track",
            songname: "VIP推荐",
            audio_info: { pay_type: 3, album_privilege: 10 },
          },
        ],
      },
    });
  });
  const result = await recommendations(
    { provider: "kugou", credential: "token=fixture" },
    "recommend-fixture",
  );
  assert.equal(
    result.sections[0].error?.code,
    "PLATFORM_VERIFICATION_REQUIRED",
  );
  assert.equal(result.sections[0].error?.platform?.upstreamCode, 20028);
  assert.equal(result.sections[0].error?.requestId, "recommend-fixture");
  assert.equal(trackPlaybackRequirement(result.sections[1].items[0]), "vip");
  assert.equal(result.sections[1].error, undefined);
});

test("Kugou VIP recommendations select verified members' tracks before limiting the section", async (t) => {
  const songs = [
    { songname: "普通曲目", audio_info: { pay_type: 0, privilege: "0" } },
    { songname: "权益未确认", audio_info: { pay_type: 3, privilege: "8" } },
    { songname: "其他付费类型", audio_info: { pay_type: 1, privilege: "10" } },
    ...Array.from({ length: 13 }, (_, i) => ({
      songname: "会员曲目 " + (i + 1),
      audio_info: { pay_type: 3, privilege: "10", privilege_128: "10" },
    })),
  ].map((song, i) => ({ ...song, hash: "hash" + i }));
  t.mock.method(globalThis, "fetch", async (input: URL) => {
    const count = Number(input.searchParams.get("pagesize"));
    return Response.json({
      status: 1,
      data: { song_list: songs.slice(0, count) },
    });
  });

  const { sections } = await recommendations({
    provider: "kugou",
    credential: "token=fixture",
  });
  assert.deepEqual(
    sections[0].items.map((track) => [
      track.title,
      trackPlaybackRequirement(track),
    ]),
    songs.slice(3, 15).map((song) => [song.songname, "vip"]),
  );
  assert.deepEqual(
    sections[1].items.slice(0, 4).map(trackPlaybackRequirement),
    [undefined, undefined, undefined, "vip"],
  );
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
    { keywords: "测试", limit: 1, offset: 0, cookie: "" },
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
    { keywords: "测试", limit: 1, offset: 1, cookie: "" },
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

test("search cursors enforce source, query and limit, and stop on the same page", async (t) => {
  const query = { provider: "netease", q: "示例", limit: 2 } as const;
  const cloud = t.mock.method(netease, "cloudsearch", async () => ({
    body: {
      code: 200,
      result: { songs: [{ id: 4, name: "一" }], hasMore: true },
    },
  }));
  const { nextCursor: cursor } = await search(query);
  assert.ok(cursor);
  for (const patch of [
    { provider: "kugou" as const },
    { q: "其他" },
    { limit: 1 },
    { cursor: "" },
    { cursor: "***" },
  ])
    await assert.rejects(search({ ...query, cursor, ...patch }), {
      code: "INVALID_CURSOR",
    });
  assert.equal(cloud.mock.callCount(), 1);
  assert.deepEqual(await search({ ...query, cursor }), {
    items: [],
    nextCursor: null,
  });
});

test("NetEase prefers the upstream total or explicit more flag to raw page length", async (t) => {
  const query = { provider: "netease", q: "示例", limit: 2 } as const;
  const songs = [
    { id: 2, name: "先" },
    { id: 1, name: "后" },
  ];
  const result: { songs: typeof songs; songCount: number; hasMore?: boolean } =
    { songs, songCount: 2 };
  t.mock.method(netease, "cloudsearch", async () => ({
    body: { code: 200, result },
  }));
  const first = await search(query);
  assert.deepEqual(
    first.items.map((item) => item.title),
    ["先", "后"],
  );
  assert.equal(first.nextCursor, null);
  result.songCount = 8;
  assert.ok((await search(query)).nextCursor);
  result.hasMore = false;
  assert.equal((await search(query)).nextCursor, null);
  result.hasMore = true;
  result.songs = [];
  assert.deepEqual(await search(query), { items: [], nextCursor: null });
});

test("Kugou uses raw totals before deduplication and distinguishes failed or empty search", async (t) => {
  const query = { provider: "kugou", q: "示例", limit: 3 } as const;
  const pages = [
    {
      data: {
        total: 4,
        lists: [
          { FileHash: "ABC", SongName: "一" },
          { FileHash: "abc", SongName: "二" },
          { FileHash: "DEF", SongName: "三" },
        ],
      },
    },
    { data: { total: 4, lists: [{ FileHash: "ghi", SongName: "四" }] } },
    { data: { total: 0 } },
    { status: 0 },
    {},
  ];
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    const params = new URL(url).searchParams;
    calls.push(params.get("page") ?? "");
    assert.equal(params.get("pagesize"), "3");
    return Response.json(pages.shift());
  });
  const first = await search(query);
  assert.deepEqual(
    first.items.map((item) => item.providerTrackKey),
    ["abc", "def"],
  );
  assert.ok(first.nextCursor);
  const second = await search({ ...query, cursor: first.nextCursor });
  assert.equal(second.items[0].providerTrackKey, "ghi");
  assert.equal(second.nextCursor, null);
  assert.deepEqual(calls, ["1", "2"]);
  assert.deepEqual(await search(query), { items: [], nextCursor: null });
  for (let n = 0; n < 2; n++)
    await assert.rejects(search(query), { code: "PLATFORM_INVALID_RESPONSE" });
});

test("partial Kugou card success cannot mask explicit credential rejection", async (t) => {
  t.mock.method(globalThis, "fetch", async (url: string) =>
    new URL(url).searchParams.get("card_id") === "3005"
      ? new Response(null, { status: 401 })
      : Response.json({ data: { list: [{ hash: "abc", songname: "示例" }] } }),
  );
  await assert.rejects(
    recommendations({ provider: "kugou", credential: "token=invalid" }),
    {
      code: "PLATFORM_REAUTH_REQUIRED",
    },
  );
});
