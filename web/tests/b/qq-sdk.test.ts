import assert from "node:assert/strict";
import Module, { createRequire } from "node:module";
import { test, type TestContext } from "node:test";
import type {
  AuthAttempt,
  PlatformAuthContext,
  Track,
} from "@/shared/contracts";
import {
  recommendations,
  resolveSource,
} from "../../src/server/platform/catalog";
import {
  readRemoteLists,
  readRemotePlaylist,
} from "../../src/server/platform/playlists";
import { parseQqLyrics } from "../../src/server/platform/qqLyrics";
import { sdkCredential, sdkSession } from "../../src/server/platform/qqSdk";
import {
  qualityOptions,
  qqQualityCandidates,
} from "../../src/shared/lib/playbackQuality";
import { trackId } from "../../src/shared/lib/trackContract";

const load = createRequire(import.meta.url);
const marker = load.resolve("server-only");
load.cache[marker] ??= Object.assign(new Module(marker), { loaded: true });
const { pollMusicQr }: typeof import("../../src/server/platform/qqSdkAuth") =
  load("../../src/server/platform/qqSdkAuth");
const {
  getQqMembership,
}: typeof import("../../src/server/platform/qqMembership") = load(
  "../../src/server/platform/qqMembership",
);
const binding = {
  provider: "qq",
  credential: sdkCredential("uin=123; euin=fixture; guid=12345"),
} as const;
const track: Track = {
  provider: "qq",
  id: trackId("qq", "song"),
  providerTrackKey: "song",
  title: "歌",
  album: null,
  artists: ["歌手"],
  durationMs: 180000,
  coverUrl: null,
  providerData: {},
};
const attempt: AuthAttempt = {
  id: "fixture",
  status: "pending",
  expiresAt: "2099-01-01T00:00:00.000Z",
};
const wx: PlatformAuthContext = {
  flow: "qr",
  channel: "wechat",
  qqQr: { type: "wx", uuid: "fixture" },
};
function reply(data: unknown) {
  return Response.json({ code: 0, req_0: { code: 0, data } });
}
function mockCgi(
  t: TestContext,
  run: (method: string, param: Record<string, unknown>) => unknown,
) {
  t.mock.method(globalThis, "fetch", async (_: unknown, init: RequestInit) => {
    const { method, param } = JSON.parse(String(init.body)).req_0;
    return reply(run(method, param));
  });
}

test("QQ membership distinguishes a generic VIP flag from luxury green and super", async (t) => {
  let details = { identity: { vip: 1, HugeVip: 0 }, svip: 0 };
  mockCgi(t, (method) => (method === "vip_login_base" ? details : {}));
  const read = () => getQqMembership(binding.credential, "123");
  assert.equal((await read()).tier, "other");
  details = { identity: { vip: 1, HugeVip: 1 }, svip: 0 };
  assert.equal((await read()).tier, "qq-green");
  details = { identity: { vip: 1, HugeVip: 1 }, svip: 1 };
  assert.equal((await read()).tier, "qq-super");
});

test("QQ marks authorization expired only after independent confirmation", async (t) => {
  let rejected = false;
  mockCgi(t, (method) => {
    if (method === "GetLoginUserInfo" && !rejected)
      return { info: { nick: "林", logo: "https://example.qlogo.cn/avatar" } };
    if (method === "vip_login_base") return { identity: { HugeVip: 1 } };
    return { code: 1000 };
  });
  await assert.rejects(readRemoteLists(binding, "123"), {
    code: "PLATFORM_INVALID_RESPONSE",
  });
  rejected = true;
  await assert.rejects(readRemoteLists(binding, "123"), {
    code: "PLATFORM_REAUTH_REQUIRED",
  });
});

test("both scan channels keep the attempt private and clear it on expiry or refusal", async (t) => {
  const responses = [
    "ptuiCB('67','0','')",
    "ptuiCB('65','0','')",
    "window.wx_errcode=408;window.wx_code=''",
    "window.wx_errcode=403;window.wx_code=''",
  ];
  t.mock.method(
    globalThis,
    "fetch",
    async () => new Response(responses.shift()),
  );
  const qq: PlatformAuthContext = {
    flow: "qr",
    channel: "qq",
    qqQr: { type: "qq", qrsig: "fixture", ptqrtoken: 1 },
  };
  for (const [context, status] of [
    [qq, "scanned"],
    [qq, "expired"],
    [wx, "pending"],
    [wx, "failed"],
  ] as const) {
    const result = await pollMusicQr(attempt, context);
    assert.equal(result.attempt.status, status);
    assert.equal(result.confirmed, undefined);
    assert.equal(
      !!result.context.qqQr,
      status === "scanned" || status === "pending",
    );
  }
});
test("a confirmed SDK login stores the verified music identity and keeps the session out of the public attempt", async (t) => {
  t.mock.method(globalThis, "fetch", async (_: unknown, init: RequestInit) => {
    if (!init.body)
      return new Response("window.wx_errcode=405;window.wx_code='fixture'");
    const { method } = JSON.parse(String(init.body)).req_0;
    if (method === "Login")
      return reply({
        musicid: "123",
        musickey: "test-only",
        encryptUin: "example",
      });
    if (method === "GetLoginUserInfo")
      return reply({
        info: { nick: "林", logo: "https://example.qlogo.cn/avatar" },
      });
    return reply({ identity: { HugeVip: 1 } });
  });
  const result = await pollMusicQr(attempt, wx);
  assert.equal(result.confirmed?.providerUserId, "123");
  assert.equal(result.confirmed?.nickname, "林");
  assert.equal(result.confirmed?.vip, true);
  assert.match(sdkSession(result.confirmed!.credential)!, /test-only/);
  assert.doesNotMatch(
    JSON.stringify([result.attempt, result.context]),
    /test-only|uuid|cookie/,
  );
  const membership = await getQqMembership(result.confirmed!.credential, "123");
  assert.equal(membership.tier, "qq-green");
  assert.equal(membership.checkPerTrack, true);
});
test("SDK credentials never leak to the optional gateway or to public recommendation sections", async (t) => {
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (_: unknown, init: RequestInit) => {
    const { method } = JSON.parse(String(init.body)).req_0;
    if (new Headers(init.headers).has("cookie")) calls.push(method);
    const songs = Array.from({ length: 21 }, (_, i) => ({
      mid: "t" + i,
      name: "歌" + i,
    }));
    if (method === "GetDetail")
      return reply({ data: { title: "飙升榜" }, songInfoList: songs });
    if (method === "get_radio_track") return reply({ tracks: songs });
    return reply({ songlist: songs });
  });
  const { sections } = await recommendations(binding);
  assert.deepEqual(
    sections.map((s) => [s.key, s.items.length]),
    [
      ["vip", 12],
      ["private", 12],
      ["treasure", 18],
      ["trend", 18],
    ],
  );
  assert.deepEqual(calls.sort(), ["get_radio_track", "uniform_get_Dissinfo"]);
});
test("SDK lists include liked and saved songs, preserve order and reject a partial import", async (t) => {
  mockCgi(t, (method, param) => {
    if (method === "GetPlaylistByUin")
      return {
        v_playlist: [
          { dirId: 201, tid: 0, dirName: "我喜欢", songNum: 2 },
          { tid: 75, dirName: "自建", songNum: 1 },
        ],
      };
    if (method === "CgiGetPlaylistFavInfo")
      return { v_list: [{ tid: 81, title: "收藏", songnum: 1 }] };
    if (method === "CgiGetDiss")
      return {
        total_song_num: 2,
        hasmore: param.song_begin ? 0 : 1,
        songlist: [
          { mid: param.song_begin ? "second" : "first", name: "歌曲" },
        ],
      };
    throw Error(method);
  });
  const lists = await readRemoteLists(binding, "123");
  assert.deepEqual(
    lists.map((l) => l.title),
    ["我喜欢", "自建", "收藏"],
  );
  const list = await readRemotePlaylist(binding, lists[0]);
  assert.deepEqual(
    list.members.map((m) => m.track.providerTrackKey),
    ["first", "second"],
  );
  await assert.rejects(readRemotePlaylist(binding, lists[1]), {
    code: "INCOMPLETE_PLAYLIST",
  });
});
test("word times, translation and romanization share one timeline and tolerate a missing auxiliary line", () => {
  const lines = parseQqLyrics(
    "[1000,600]あ(1000,300)い(1300,300)\n[1800,500]ね(1800,500)",
    "[00:01.02]爱",
    "[00:01.80]ne",
  );
  assert.deepEqual(lines[0].words?.[1], { text: "い", start: 1.3, end: 1.6 });
  assert.equal(lines[0].translation, "爱");
  assert.equal(lines[0].romanization, undefined);
  assert.equal(lines[1].romanization, "ne");
  assert.deepEqual(parseQqLyrics("[00:01.20]逐行"), [
    { time: 1.2, text: "逐行" },
  ]);
});
test("source selection uses actual files, requires evidence for Hi-Res and never promotes previews", async (t) => {
  let entries: Record<string, unknown>[] = [];
  let size = 0;
  mockCgi(t, (method, param) => {
    if (method === "get_song_detail_yqq")
      return {
        track_info: {
          file: {
            media_mid: "media",
            size_hires: size,
            hires_bitdepth: 24,
            hires_sample: 96000,
            b_30s: 0,
            e_30s: 30000,
          },
        },
      };
    const files = param.filename as string[];
    return {
      sip: [
        "https://ws.stream.qqmusic.qq.com/",
        "http://isure.stream.qqmusic.qq.com/",
      ],
      midurlinfo: entries.length
        ? entries
        : files.map((purl) => ({ purl, size: 12345 })).reverse(),
    };
  });
  for (const { id } of qualityOptions.qq) {
    const result = await resolveSource({ ...binding, track, quality: id });
    assert.equal(result.quality, id === "qq-hires" ? "qq-lossless" : id);
    assert.equal(result.backupUrls?.length, 1);
    const candidates = qqQualityCandidates(id);
    assert.equal(candidates.length, new Set(candidates).size);
  }
  size = 12345;
  assert.equal(
    (await resolveSource({ ...binding, track, quality: "qq-hires" })).quality,
    "qq-hires",
  );
  entries = [{ purl: "RS02clip.mp3" }, { purl: "M500song.mp3" }];
  const fallback = await resolveSource({
    ...binding,
    track,
    quality: "qq-master",
  });
  assert.equal(fallback.quality, "128");
  assert.equal(fallback.preview, undefined);
  entries.pop();
  const preview = await resolveSource({ ...binding, track });
  assert.equal(preview.preview, true);
  assert.equal(preview.durationMs, 30000);
  entries = [{ result: 104003, purl: "" }];
  await assert.rejects(resolveSource({ ...binding, track }), {
    code: "SOURCE_NOT_FOUND",
  });
  entries = [{ purl: "https://example.org/M500song.mp3" }];
  await assert.rejects(resolveSource({ ...binding, track }), {
    code: "PLATFORM_INVALID_RESPONSE",
  });
});
