import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import {
  lyrics,
  recommendations,
  resolveSource,
  search,
} from "../../src/server/platform/catalog";
import { PlatformError } from "../../src/server/platform/request";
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

function qqSong(songmid: string, songid: number) {
  return {
    songmid,
    songid,
    strMediaMid: "Media" + songid,
    songname: "Song " + songid,
    singer: [{ name: "First singer" }, { name: "Second singer" }],
    albumname: "Album " + songid,
    albummid: "Album" + songid,
    interval: 269,
  };
}

function qqSearchResponse(list: unknown[], sum: number, meta = {}) {
  return Response.json({
    code: 0,
    req_0: {
      code: 0,
      data: { body: { qc: [], item_song: list }, meta: { sum, ...meta } },
    },
  });
}

test("QQ search retains all 62 case-sensitive MIDs across oversize upstream pages", async (t) => {
  const rows = Array.from({ length: 62 }, (_, i) =>
    qqSong(i === 0 ? "TrackA" : i === 1 ? "trackA" : "Track" + i, i + 1),
  );
  const pages = [rows.slice(0, 20), rows.slice(20, 42), rows.slice(42)];
  const requests: number[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(url, "https://u.y.qq.com/cgi-bin/musicu.fcg");
    const { req_0, comm } = JSON.parse(String(init.body));
    assert.equal(req_0.method, "DoSearchForQQMusicMobile");
    assert.equal(req_0.param.query, "晴天");
    assert.equal(req_0.param.num_per_page, 20);
    assert.equal(req_0.param.highlight, 0);
    assert.equal(comm.uin, 0);
    const page = req_0.param.page_num;
    requests.push(page);
    return qqSearchResponse(pages[page - 1], 60);
  });

  const query = { provider: "qq", q: "晴天", limit: 20 } as const;
  const first = await search(query);
  assert.ok(first.nextCursor);
  for (const change of [
    { provider: "kugou" as const },
    { q: "夜曲" },
    { limit: 19 },
  ]) {
    await assert.rejects(
      search({ ...query, cursor: first.nextCursor, ...change }),
      {
        code: "INVALID_CURSOR",
      },
    );
  }

  const second = await search({ ...query, cursor: first.nextCursor });
  assert.ok(second.nextCursor);
  const third = await search({ ...query, cursor: second.nextCursor });
  assert.ok(third.nextCursor);
  const last = await search({ ...query, cursor: third.nextCursor });
  assert.equal(last.nextCursor, null);
  assert.deepEqual(requests, [1, 2, 3]);
  assert.deepEqual(
    [
      first.items.length,
      second.items.length,
      third.items.length,
      last.items.length,
    ],
    [20, 20, 20, 2],
  );
  assert.deepEqual(
    [...first.items, ...second.items, ...third.items, ...last.items].map(
      (track) => track.id,
    ),
    rows.map((row) => trackId("qq", row.songmid)),
  );
  const track = first.items[0];
  assert.deepEqual(track.artists, ["First singer", "Second singer"]);
  assert.deepEqual(track.providerData, { songId: "1", mediaMid: "Media1" });
  assert.equal(track.album, "Album 1");
  assert.match(track.coverUrl ?? "", /Album1[.]jpg$/);
  assert.equal(track.durationMs, 269_000);
  assert.deepEqual(fromProviderTrack("qq", toViewTrack(track)), track);
});

test("QQ search skips duplicate pages, retries the same cursor and detects a changed partial page", async (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  const [a, b, c, d, e, f] = ["a", "b", "c", "d", "e", "f"].map((mid, i) =>
    qqSong(mid, i + 1),
  );
  let changed = false;
  let fail = false;
  const called: number[] = [];
  t.mock.method(globalThis, "fetch", async (_: unknown, init: RequestInit) => {
    const page = JSON.parse(String(init.body)).req_0.param.page_num;
    called.push(page);
    if (fail) return Response.json({ code: 500 }, { status: 503 });
    return qqSearchResponse(
      [[a, b], [a, b], changed ? [e, d, c] : [c, d, e], [a, f]][page - 1],
      8,
    );
  });
  const query = { provider: "qq", q: "repeat", limit: 2 } as const;
  const first = await search(query);
  const second = await search({ ...query, cursor: first.nextCursor });
  assert.ok(second.nextCursor);
  assert.deepEqual(
    second.items.map((track) => track.providerTrackKey),
    ["c", "d"],
  );
  assert.deepEqual(called, [1, 2, 3]);

  fail = true;
  await assert.rejects(search({ ...query, cursor: second.nextCursor }), {
    code: "UPSTREAM_UNAVAILABLE",
  });
  fail = false;
  changed = true;
  const cached = await search({ ...query, cursor: second.nextCursor });
  assert.deepEqual(
    cached.items.map((track) => track.providerTrackKey),
    ["e", "f"],
  );
  t.mock.timers.tick(46_000);
  await assert.rejects(search({ ...query, cursor: second.nextCursor }), {
    code: "SEARCH_RESULTS_CHANGED",
    status: 409,
  });
  changed = false;
  const third = await search({ ...query, cursor: second.nextCursor });
  assert.deepEqual(
    third.items.map((track) => track.providerTrackKey),
    ["e", "f"],
  );
  assert.equal(third.nextCursor, null);
});

test("QQ search bounds the number of repeated pages", async (t) => {
  const fetchMock = t.mock.method(globalThis, "fetch", async () =>
    qqSearchResponse([qqSong("mid", 1)], 600),
  );
  const query = { provider: "qq", q: "repeat", limit: 1 } as const;
  const first = await search(query);
  assert.ok(first.nextCursor);
  assert.deepEqual(await search({ ...query, cursor: first.nextCursor }), {
    items: [],
    nextCursor: null,
  });
  assert.equal(fetchMock.mock.callCount(), 5);
});

test("QQ search can continue past the upstream reported cap of 600", async (t) => {
  const pages: number[] = [];
  t.mock.method(globalThis, "fetch", async (_: unknown, init: RequestInit) => {
    const page = JSON.parse(String(init.body)).req_0.param.page_num;
    pages.push(page);
    const start = (page - 1) * 50;
    const length = Math.min(Math.max(601 - start, 0), 50);
    return qqSearchResponse(
      Array.from({ length }, (_, offset) =>
        qqSong("mid" + (start + offset), start + offset + 1),
      ),
      600,
    );
  });
  const query = { provider: "qq", q: "晴天", limit: 50 } as const;
  let cursor: string | null = null;
  for (let page = 1; page <= 12; page++) {
    const result = await search({ ...query, cursor });
    assert.equal(result.items.length, 50);
    assert.ok(result.nextCursor);
    cursor = result.nextCursor;
  }
  const last = await search({ ...query, cursor });
  assert.deepEqual(
    last.items.map((track) => track.providerTrackKey),
    ["mid600"],
  );
  assert.equal(last.nextCursor, null);
  assert.deepEqual(
    pages,
    Array.from({ length: 14 }, (_, i) => i + 1),
  );
});

test("QQ search distinguishes missing rows and failures from a real empty search", async (t) => {
  let body: object = { code: 0, body: { qc: [] }, meta: { sum: 0 } };
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ code: 0, req_0: { code: 0, data: body } }),
  );
  const query = { provider: "qq", q: "empty" } as const;
  await assert.rejects(search(query), { code: "PLATFORM_INVALID_RESPONSE" });
  body = { code: 0, subcode: 4000, body: { item_song: [] }, meta: { sum: 0 } };
  await assert.rejects(search(query), {
    code: "UPSTREAM_UNAVAILABLE",
    details: {
      provider: "qq",
      operation: "qq-search",
      upstreamStatus: 200,
      upstreamCode: 0,
      upstreamSubcode: 4000,
    },
  });
  body = { code: 0, body: { item_song: [] }, meta: { sum: 0, is_filter: 0 } };
  assert.deepEqual(await search(query), { items: [], nextCursor: null });
});

test("QQ can recover from an empty HTTP 500 without reporting outages as zero matches", async (t) => {
  const itemlist = [{ mid: "SongA", name: "晴天", singer: "周杰伦" }];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    if (url.hostname === "u.y.qq.com")
      return new Response(null, { status: 500 });
    return Response.json({ code: 0, data: { song: { itemlist } } });
  });
  const query = { provider: "qq", q: "晴天" } as const;
  const result = await search(query);
  assert.equal(result.items[0].providerTrackKey, "SongA");
  assert.equal(result.nextCursor, null);
  itemlist.length = 0;
  await assert.rejects(search(query), { code: "UPSTREAM_UNAVAILABLE" });
});

test("QQ filtered first page uses public song matches and enriches them in order", async (t) => {
  const calls: string[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (input: RequestInfo | URL, init: RequestInit) => {
      const url = new URL(String(input));
      if (url.hostname === "c.y.qq.com") {
        calls.push(url.pathname);
        assert.equal(url.searchParams.get("key"), "晴天");
        assert.equal(new Headers(init.headers).has("Cookie"), false);
        const itemlist = [
          { id: "97773", mid: "SongA", name: "晴天", singer: "周杰伦" },
          { id: "2", mid: "SongB", name: "晴天", singer: "刘瑞琦" },
        ];
        return Response.json({ code: 0, data: { song: { itemlist } } });
      }
      const { method, param } = JSON.parse(String(init.body)).req_0;
      calls.push(method);
      if (method === "DoSearchForQQMusicMobile")
        return qqSearchResponse([], 0, { is_filter: -12, nextpage: -1 });
      assert.deepEqual(param.ids, [97773, 2]);
      const tracks = [
        {
          id: 97773,
          mid: "SongA",
          file: { media_mid: "MediaA" },
          interval: 269,
          pay: { pay_play: 1 },
        },
      ];
      return Response.json({ code: 0, req_0: { code: 0, data: { tracks } } });
    },
  );
  const query = { provider: "qq", q: "晴天", limit: 1 } as const;
  const first = await search(query);
  assert.ok(first.nextCursor);
  const [song] = first.items;
  assert.equal(song.providerTrackKey, "SongA");
  assert.equal(song.providerData.mediaMid, "MediaA");
  assert.equal(song.durationMs, 269000);
  assert.equal(trackPlaybackRequirement(song), "vip");
  const last = await search({ ...query, cursor: first.nextCursor });
  assert.deepEqual(last.items[0].artists, ["刘瑞琦"]);
  assert.equal(last.nextCursor, null);
  assert.deepEqual(calls, [
    "DoSearchForQQMusicMobile",
    "/splcloud/fcgi-bin/smartbox_new.fcg",
    "CgiGetTrackInfo",
  ]);
});

test("QQ search respects nextpage, binding changes and filtered continuation pages", async (t) => {
  const binding = {
    provider: "qq",
    accountId: "11",
    credentialVersion: "1",
    credential: "qq-sdk:v1:uin=123",
  } as const;
  const query = { provider: "qq", q: "夜曲", limit: 1 } as const;
  let filtered = true;
  t.mock.method(globalThis, "fetch", async (_: unknown, init: RequestInit) => {
    const { comm, req_0 } = JSON.parse(String(init.body));
    assert.equal(comm.uin, 123);
    if (req_0.param.page_num === 1)
      return qqSearchResponse([qqSong("a", 1)], 1, { nextpage: 2 });
    if (filtered) return qqSearchResponse([], 0, { is_filter: -12 });
    return qqSearchResponse([qqSong("b", 2)], 600, { nextpage: -1 });
  });
  const { nextCursor } = await search(query, binding);
  assert.ok(nextCursor);
  const next = { ...query, cursor: nextCursor };
  await assert.rejects(search(next), { code: "SEARCH_RESULTS_CHANGED" });
  await assert.rejects(search(next, { ...binding, credentialVersion: "2" }), {
    code: "SEARCH_RESULTS_CHANGED",
  });
  await assert.rejects(search(next, binding), {
    code: "PLATFORM_INVALID_RESPONSE",
  });
  filtered = false;
  const last = await search(next, binding);
  assert.equal(last.items[0].providerTrackKey, "b");
  assert.equal(last.nextCursor, null);
});

test("QQ playback requests the chosen quality and reports only the returned profile", async (t) => {
  const provider = "qq" as const;
  const track = {
    id: trackId(provider, "SongMid"),
    provider,
    providerTrackKey: "SongMid",
    title: "QQ track",
    artists: [],
    album: null,
    coverUrl: null,
    durationMs: 240_000,
    providerData: { mediaMid: "MediaMid" },
  };
  const requested: string[] = [];
  let standardAvailable = true;
  t.mock.method(globalThis, "fetch", async (url: URL) => {
    const input = JSON.parse(url.searchParams.get("data") ?? "null");
    const [filename] = input.req_0.param.filename;
    requested.push(filename);
    const available =
      filename.startsWith("C400") ||
      (standardAvailable && filename.startsWith("M500"));
    return Response.json({
      code: 0,
      req_0: {
        code: 0,
        data: {
          sip: ["https://music.qq.com/"],
          midurlinfo: [{ songmid: "SongMid", purl: available ? filename : "" }],
        },
      },
    });
  });
  const input = { provider, credential: "fixture", track };
  assert.equal(
    (await resolveSource({ ...input, quality: "128" })).quality,
    "128",
  );
  assert.deepEqual(requested.splice(0), ["M500SongMidMediaMid.mp3"]);
  assert.equal(
    (await resolveSource({ ...input, quality: "320" })).quality,
    "128",
  );
  assert.deepEqual(requested.splice(0), [
    "M800SongMidMediaMid.mp3",
    "M500SongMidMediaMid.mp3",
  ]);
  standardAvailable = false;
  const fallback = await resolveSource({ ...input, quality: "128" });
  assert.match(fallback.url, /C400SongMidMediaMid[.]m4a$/);
  assert.equal(fallback.quality, "qq-smooth");
  assert.deepEqual(requested.splice(0), [
    "M500SongMidMediaMid.mp3",
    "C400SongMidMediaMid.m4a",
  ]);
  assert.equal(
    (await resolveSource({ ...input, quality: "qq-smooth" })).quality,
    "qq-smooth",
  );
  assert.deepEqual(requested, ["C400SongMidMediaMid.m4a"]);
});

test("QQ playback refuses preview-only streams and retains platform failure codes", async (t) => {
  const provider = "qq" as const;
  const track = {
    id: trackId(provider, "SongMid"),
    provider,
    providerTrackKey: "SongMid",
    title: "QQ track",
    artists: [],
    album: null,
    coverUrl: null,
    durationMs: 180_000,
    providerData: {},
  };
  let body: object = {
    code: 0,
    req_0: {
      code: 0,
      data: {
        sip: ["https://music.qq.com/"],
        midurlinfo: [{ songmid: "SongMid", purl: "RS02Synthetic.mp3" }],
      },
    },
  };
  const fetchMock = t.mock.method(globalThis, "fetch", async () =>
    Response.json(body),
  );
  const input = {
    provider,
    credential: "fixture",
    track,
    quality: "128" as const,
  };
  await assert.rejects(resolveSource(input), {
    status: 403,
    code: "TRACK_ACCESS_RESTRICTED",
    message: "QQ音乐本次只返回试听音源，无法完整播放。",
  });
  assert.equal(fetchMock.mock.callCount(), 2);

  for (const upstream of [
    { code: 500001 },
    { code: 0, req_0: { code: 500001 } },
  ]) {
    body = upstream;
    await assert.rejects(
      resolveSource(input),
      (error) =>
        error instanceof PlatformError &&
        error.code === "UPSTREAM_UNAVAILABLE" &&
        error.details?.operation === "qq-source" &&
        error.details?.upstreamStatus === 200 &&
        error.details?.upstreamCode === 500001,
    );
  }
  assert.equal(fetchMock.mock.callCount(), 4);
});

test("QQ public recommendation sections have separate sources and independent errors", async (t) => {
  let risingFails = false;
  t.mock.method(globalThis, "fetch", async (url: URL, init: RequestInit) => {
    assert.equal(String(url), "https://u.y.qq.com/cgi-bin/musicu.fcg");
    assert.equal(new Headers(init.headers).has("cookie"), false);
    const { req_0: request } = JSON.parse(String(init.body));
    if (request.method === "get_new_song_info") {
      assert.deepEqual(request.param, { type: 5 });
      const fresh = qqSong("Fresh", 1);
      return Response.json({
        code: 0,
        req_0: { code: 0, data: { songlist: [fresh, fresh] } },
      });
    }
    assert.equal(request.method, "GetDetail");
    assert.deepEqual(request.param, {
      topid: 62,
      offset: 0,
      num: 18,
      period: "",
    });
    return risingFails
      ? Response.json({ code: 503 }, { status: 503 })
      : Response.json({
          code: 0,
          req_0: {
            code: 0,
            data: {
              data: { title: "飙升榜" },
              songInfoList: [qqSong("Rising", 2)],
            },
          },
        });
  });
  const input = { provider: "qq", credential: "fixture" } as const;
  const { sections } = await recommendations(input);
  assert.deepEqual(
    sections.map((section) => section.key),
    ["vip", "private", "treasure", "trend"],
  );
  assert.deepEqual(
    sections.map((section) =>
      section.items.map((track) => track.providerTrackKey),
    ),
    [[], [], ["Fresh"], ["Rising"]],
  );
  assert.ok(
    sections
      .slice(0, 2)
      .every(
        ({ error }) => error?.code === "QQ_PERSONAL_RECOMMENDATION_UNAVAILABLE",
      ),
  );
  risingFails = true;
  const partial = await recommendations(input);
  assert.deepEqual(partial.sections[2], sections[2]);
  assert.equal(partial.sections[3].error?.code, "UPSTREAM_UNAVAILABLE");
});

test("QQ lyrics align available plain text, distinguish confirmed empty responses and retain business errors", async (t) => {
  const provider = "qq" as const;
  const track = {
    provider,
    id: trackId(provider, "SongMid"),
    providerTrackKey: "SongMid",
    title: "Lyrics",
    artists: [],
    album: null,
    coverUrl: null,
    durationMs: null,
    providerData: {},
  };
  let body: Record<string, unknown> = {
    code: 0,
    lyric: Buffer.from("[00:01.20]甲\n[00:02.00]乙\n[00:03.40]丙").toString(
      "base64",
    ),
    trans: "[00:03.400]three\n[00:01.2]one",
    roma: "[00:02.000]yi",
  };
  t.mock.method(globalThis, "fetch", async (url: URL) => {
    assert.equal(url.pathname, "/lyric/fcgi-bin/fcg_query_lyric_new.fcg");
    assert.equal(url.searchParams.get("songmid"), "SongMid");
    return Response.json(body);
  });
  const input = { provider, track, credential: "" };
  assert.deepEqual(await lyrics(input), {
    lines: [
      { time: 1.2, text: "甲", translation: "one" },
      { time: 2, text: "乙", romanization: "yi" },
      { time: 3.4, text: "丙", translation: "three" },
    ],
  });
  body = { code: 0, lyric: "" };
  assert.deepEqual(await lyrics(input), { lines: [] });
  body = { code: 0, subcode: 4000, lyric: "" };
  await assert.rejects(lyrics(input), {
    code: "UPSTREAM_UNAVAILABLE",
    details: {
      provider: "qq",
      operation: "qq-lyrics",
      upstreamStatus: 200,
      upstreamCode: 0,
      upstreamSubcode: 4000,
    },
  });
  body = { code: 0, lyric: "AAAA" };
  await assert.rejects(lyrics(input), { code: "PLATFORM_INVALID_RESPONSE" });
});

test("QQ search fills missing Song MID by numeric ID and never substitutes a media MID", async (t) => {
  let detailsAvailable = true;
  t.mock.method(
    globalThis,
    "fetch",
    async (input: RequestInfo | URL, init: RequestInit) => {
      const url = new URL(String(input));
      assert.equal(url.hostname, "u.y.qq.com");
      const request = JSON.parse(String(init.body));
      if (request.req_0.method === "DoSearchForQQMusicMobile")
        return qqSearchResponse([{ songid: 97773, media_mid: "OtherMID" }], 1);
      assert.equal(request.req_0.method, "CgiGetTrackInfo");
      assert.deepEqual(request.req_0.param.ids, [97773]);
      return Response.json({
        code: 0,
        req_0: {
          code: 0,
          data: {
            tracks: detailsAvailable
              ? [{ id: 97773, mid: "RealMID", file: { media_mid: "OtherMID" } }]
              : [],
          },
        },
      });
    },
  );
  const query = { provider: "qq", q: "晴天" } as const;
  const result = await search(query);
  assert.equal(result.items[0].id, trackId("qq", "RealMID"));
  assert.deepEqual(result.items[0].providerData, {
    songId: "97773",
    mediaMid: "OtherMID",
  });
  detailsAvailable = false;
  await assert.rejects(search(query), { code: "UPSTREAM_UNAVAILABLE" });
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
