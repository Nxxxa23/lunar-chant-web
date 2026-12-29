import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import {
  readRemoteLists,
  readRemotePlaylist,
} from "../../src/server/platform/playlists";
import { PlatformError } from "../../src/server/platform/request";

const auth = { provider: "netease", credential: "test-cookie" } as const;
const netease = createRequire(import.meta.url)(
  "@neteasecloudmusicapienhanced/api",
);

test("QQ playlist imports preserve all member occurrences and reject incomplete or changing pages", async (t) => {
  const provider = "qq" as const;
  const account = { provider, credential: "uin=o123; qqmusic_key=fixture" };
  const list = {
    provider,
    providerPlaylistId: "7594432774",
    providerOwnerUserId: "other-owner",
    globalCollectionId: null,
    title: "QQ fixture",
    description: "",
    coverUrl: null,
    trackCount: 1002,
    isFavorite: false,
  };
  const rows = Array.from({ length: 1002 }, (_, index) => ({
    id: index + 1,
    mid: "Mid" + (index === 1001 ? 0 : index),
    name: "Track " + index,
  }));
  const offsets: number[] = [];
  let mode: "complete" | "repeat" | "changed" | "missing" | "denied" | "empty" =
    "complete";
  t.mock.method(globalThis, "fetch", async (url: URL, init: RequestInit) => {
    assert.equal(String(url), "https://u.y.qq.com/cgi-bin/musicu.fcg");
    assert.equal(new Headers(init.headers).get("cookie"), account.credential);
    const { req_0: request } = JSON.parse(String(init.body));
    assert.equal(request.method, "CgiGetDiss");
    assert.equal(request.param.disstid, 7594432774);
    const { song_begin: offset, song_num: limit } = request.param;
    offsets.push(offset);
    const total = mode === "empty" ? 0 : rows.length;
    if (mode === "denied")
      return Response.json({
        code: 0,
        req_0: { code: 0, data: { code: 0, subcode: 4000 } },
      });
    const songs =
      mode === "empty" || (mode === "missing" && offset > 0)
        ? []
        : mode === "repeat" && offset > 0
          ? rows.slice(0, limit)
          : rows.slice(offset, offset + limit);
    return Response.json({
      code: 0,
      req_0: {
        code: 0,
        data: {
          code: 0,
          subcode: 0,
          total_song_num: total,
          songlist_size: songs.length,
          songlist: songs,
          hasmore: Number(offset + songs.length < total),
          dirinfo: {
            song_update_time: mode === "changed" && offset > 0 ? 2 : 1,
          },
        },
      },
    });
  });
  const result = await readRemotePlaylist(account, list);
  assert.deepEqual(offsets, [0, 500, 1000]);
  assert.equal(result.providerOwnerUserId, "other-owner");
  assert.deepEqual(
    result.members.map(({ track }) => track.providerTrackKey),
    rows.map(({ mid }) => mid),
  );
  for (const invalid of ["repeat", "changed", "missing"] as const) {
    mode = invalid;
    await assert.rejects(readRemotePlaylist(account, list), {
      code: "UPSTREAM_UNAVAILABLE",
    });
  }
  mode = "denied";
  await assert.rejects(
    readRemotePlaylist(account, list),
    (error) =>
      error instanceof PlatformError && error.details?.upstreamSubcode === 4000,
  );
  mode = "empty";
  assert.deepEqual(
    (await readRemotePlaylist(account, { ...list, trackCount: 0 })).members,
    [],
  );
});

async function readFirst() {
  const [list] = await readRemoteLists(auth, "123");
  return readRemotePlaylist(auth, list);
}

test("NetEase requires the authenticated owner and specialType, never title alone", async (t) => {
  t.mock.method(netease, "user_playlist", async () => ({
    body: {
      code: 200,
      more: false,
      playlist: [
        {
          id: 1,
          userId: 123,
          name: "自定义名称",
          specialType: 5,
          coverImgUrl: "https://example.test/cover",
          trackCount: 3,
        },
        { id: 2, userId: 456, name: "我喜欢的音乐", specialType: 5 },
        { id: 3, userId: 123, name: "我喜欢的音乐", specialType: 0 },
      ],
    },
  }));
  const lists = await readRemoteLists(auth, "123");
  assert.deepEqual(
    lists.map((item) => item.isFavorite),
    [true, false, false],
  );
  assert.equal(lists[0].coverUrl, "https://example.test/cover");
  assert.equal(lists[0].trackCount, 3);
  assert.equal("members" in lists[0], false);
});

test("NetEase reuses the playlist detail tracks and pages through the remaining IDs in order", async (t) => {
  const ids = Array.from({ length: 10003 }, (_, index) => index + 1);
  ids[10002] = 2;
  const requested: string[] = [];
  const list = Array.from({ length: 51 }, (_, index) => ({ id: index + 1 }));
  const listPages: number[] = [];
  const trackPages: string[][] = [];
  t.mock.method(
    netease,
    "user_playlist",
    async ({ offset, limit }: { offset: number; limit: number }) => {
      listPages.push(offset);
      return {
        body: {
          code: 200,
          playlist: list.slice(offset, offset + limit),
          more: offset + limit < list.length,
        },
      };
    },
  );
  t.mock.method(netease, "playlist_detail", async ({ id }: { id: string }) => {
    requested.push(id);
    const members = id === "51" ? ids : [];
    return {
      body: {
        code: 200,
        playlist: {
          trackIds: members.map((id) => ({ id })),
          trackCount: members.length ? members.length + 2 : 0,
          tracks: members
            .slice(0, 2)
            .reverse()
            .map((id) => ({ id, name: "Track " + id })),
        },
      },
    };
  });
  t.mock.method(netease, "song_detail", async ({ ids }: { ids: string }) => {
    const page = ids.split(",");
    trackPages.push(page);
    return {
      body: {
        code: 200,
        songs: page
          .slice()
          .reverse()
          .map((id) => ({ id, name: `Track ${id}` })),
      },
    };
  });

  const playlists = await readRemoteLists(auth, "123");
  assert.deepEqual(listPages, [0, 50]);
  assert.equal(playlists.length, 51);
  assert.deepEqual(requested, []);
  const result = await readRemotePlaylist(auth, playlists[50]);
  assert.deepEqual(requested, ["51"]);
  assert.equal(trackPages.length, 11);
  assert.deepEqual(trackPages.flat(), ids.slice(2).map(String));
  assert.deepEqual(
    result.members.map((item) => item.track.providerTrackKey),
    ids.map(String),
  );
});

test("NetEase fails readback when listed tracks cannot be fetched", async (t) => {
  const detail = {
    code: 200,
    playlist: { trackIds: [{ id: 1 }], trackCount: 1, tracks: [] },
  };
  t.mock.method(netease, "user_playlist", async () => ({
    body: { code: 200, playlist: [{ id: 1 }], more: false },
  }));
  t.mock.method(netease, "playlist_detail", async () => ({ body: detail }));
  t.mock.method(netease, "song_detail", async () => {
    throw new Error("upstream unavailable");
  });
  t.mock.method(netease, "playlist_track_all", async () => {
    throw new Error("upstream unavailable");
  });
  t.mock.method(globalThis, "fetch", async (url: string) =>
    new URL(url).pathname.endsWith("/playlist/detail")
      ? Response.json(detail)
      : Response.json({ code: 200, songs: [] }),
  );

  await assert.rejects(readFirst(), {
    code: "NETEASE_PLAYLIST_READ_FAILED",
  });
});

test("NetEase does not treat a missing track ID list as an empty playlist", async (t) => {
  const detail = {
    code: 200,
    playlist: { trackIds: [], trackCount: 2, tracks: [] },
  };
  t.mock.method(netease, "user_playlist", async () => ({
    body: { code: 200, playlist: [{ id: 1 }], more: false },
  }));
  t.mock.method(netease, "playlist_detail", async () => ({ body: detail }));
  t.mock.method(globalThis, "fetch", async () => Response.json(detail));

  await assert.rejects(readFirst(), {
    code: "NETEASE_PLAYLIST_READ_FAILED",
  });
});

test("NetEase reports a platform timeout when playlist readback runs out of time", async (t) => {
  t.mock.method(netease, "user_playlist", async () => ({
    body: { code: 200, playlist: [{ id: 1 }], more: false },
  }));
  t.mock.method(netease, "playlist_detail", async () => {
    throw new PlatformError(504, "PLATFORM_TIMEOUT", "request timed out");
  });
  t.mock.method(
    globalThis,
    "fetch",
    async () => new Response(null, { status: 504 }),
  );

  await assert.rejects(readFirst(), {
    status: 504,
    code: "PLATFORM_TIMEOUT",
  });
});

const kugou = {
  provider: "kugou",
  credential: "userid=123;token=test",
} as const;

test("Kugou previews paginate separately, preserving repeated hashes and file IDs across detail pages", async (t) => {
  const catalog = Array.from({ length: 101 }, (_, i) => ({
    listid: i + 1,
    name: i === 100 ? "我喜欢" : "我喜欢的摇滚",
    userid: "123",
    count: 501,
  }));
  const entries = Array.from({ length: 501 }, (_, i) => ({
    hash: "AbC",
    fileid: 1000 + i,
    filename: "歌手 - 歌曲",
  }));
  const listPages: number[] = [];
  const trackPages: number[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname;
    const { page, pagesize, type, listid } = JSON.parse(String(init.body));
    if (path === "/v7/get_all_list") {
      if (type !== 0) return Response.json({ data: { list: [], total: 0 } });
      listPages.push(page);
      return Response.json({
        data: {
          list: catalog.slice((page - 1) * pagesize, page * pagesize),
          total: catalog.length,
        },
      });
    }
    assert.equal(path, "/v4/get_list_all_file");
    assert.equal(listid, "101");
    trackPages.push(page);
    return Response.json({
      data: { info: entries.slice((page - 1) * pagesize, page * pagesize) },
    });
  });
  const lists = await readRemoteLists(kugou, "123");
  assert.deepEqual(listPages, [1, 2]);
  assert.deepEqual(trackPages, []);
  assert.equal(lists.length, 101);
  assert.equal(lists[0].isFavorite, false);
  assert.equal(lists[100].isFavorite, true);
  const result = await readRemotePlaylist(kugou, lists[100]);
  assert.deepEqual(trackPages, [1, 2]);
  assert.equal(result.members.length, 501);
  assert.equal(result.members[0].track.id, result.members[500].track.id);
  assert.equal(result.members[500].providerEntryId, "1500");
});

const kugouFavorites = {
  provider: "kugou" as const,
  providerPlaylistId: "1",
  title: "我喜欢",
  description: "",
  providerOwnerUserId: "123",
  globalCollectionId: null,
  coverUrl: null,
  trackCount: 501,
  isFavorite: true,
};

test("Kugou restarts favorites on v3 after 30228 without mixing page sizes", async (t) => {
  const entries = Array.from({ length: 501 }, (_, i) => ({
    hash: "AbC",
    fileid: i + 1,
    filename: "歌手 - 歌曲",
  }));
  const requests: unknown[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname;
    const body = JSON.parse(String(init.body));
    const { page, pagesize, listid, userid, show_relate_goods } = body;
    requests.push([path, page, pagesize, listid, userid, show_relate_goods]);
    if (path === "/v4/get_list_all_file") {
      if (page === 1)
        return Response.json({ data: { info: entries.slice(1) } });
      return Response.json({ status: 0, error_code: 30228 });
    }
    return Response.json({
      status: 1,
      data: { info: entries.slice((page - 1) * pagesize, page * pagesize) },
    });
  });
  const result = await readRemotePlaylist(kugou, kugouFavorites);
  assert.deepEqual(requests, [
    ["/v4/get_list_all_file", 1, 500, "1", "123", 0],
    ["/v4/get_list_all_file", 2, 500, "1", "123", 0],
    ["/v4/get_list_all_file_v3", 1, 300, "1", "123", undefined],
    ["/v4/get_list_all_file_v3", 2, 300, "1", "123", undefined],
  ]);
  assert.deepEqual(
    result.members.map((entry) => entry.providerEntryId),
    entries.map((entry) => String(entry.fileid)),
  );
});

test("Kugou retries 30228 only once and preserves other platform errors", async (t) => {
  const paths: string[] = [];
  let errorCode = 30228;
  t.mock.method(globalThis, "fetch", async (url: string) => {
    paths.push(new URL(url).pathname);
    return Response.json({ status: 0, error_code: errorCode });
  });
  await assert.rejects(readRemotePlaylist(kugou, kugouFavorites), {
    details: {
      operation: "/v4/get_list_all_file_v3",
      provider: "kugou",
      upstreamStatus: 200,
      upstreamState: 0,
      upstreamCode: 30228,
    },
  });
  errorCode = 20017;
  await assert.rejects(readRemotePlaylist(kugou, kugouFavorites), {
    code: "PLATFORM_REAUTH_REQUIRED",
  });
  errorCode = 99999;
  await assert.rejects(readRemotePlaylist(kugou, kugouFavorites), {
    code: "UPSTREAM_REQUEST_REJECTED",
  });
  assert.deepEqual(paths, [
    "/v4/get_list_all_file",
    "/v4/get_list_all_file_v3",
    "/v4/get_list_all_file",
    "/v4/get_list_all_file",
  ]);
});

test("Kugou rejects truncated pages, invalid rows and malformed upstream payloads", async (t) => {
  const list = {
    ...kugouFavorites,
    title: "音乐",
    trackCount: 2,
    isFavorite: false,
  };
  const pages = [
    { data: { info: [{ hash: "abc", fileid: 7, filename: "歌手 - 歌曲" }] } },
    { data: { info: [] } },
    { data: { info: [{ hash: "abc" }, null] } },
    {},
  ];
  t.mock.method(globalThis, "fetch", async () => Response.json(pages.shift()));
  for (let n = 0; n < 3; n++)
    await assert.rejects(readRemotePlaylist(kugou, list), {
      code: "KUGOU_PLAYLIST_READ_FAILED",
    });
  assert.equal(pages.length, 0);
});
