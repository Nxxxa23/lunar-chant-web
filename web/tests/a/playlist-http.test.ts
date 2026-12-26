import assert from "node:assert/strict";
import Module, { createRequire } from "node:module";
import { test, type TestContext } from "node:test";
import { PlatformError } from "@/server/platform/request";
import type {
  AccountSummary,
  MusicProvider,
  PlatformPlaylist,
  RemoteList,
  SessionView,
  Track,
} from "@/shared/contracts";

const testRequire = createRequire(__filename);
const marker = testRequire.resolve("server-only");
testRequire.cache[marker] ??= Object.assign(new Module(marker), {
  loaded: true,
});
const {
  createPlaylistHandlers,
}: typeof import("@/server/account/playlist-handlers") = testRequire(
  "../../src/server/account/playlist-handlers",
);

const site = "https://a06.example.test";
const backend = "http://127.0.0.1:18006";
const token = "a06-fixture-internal";
const requestId = "a06-fixture-request";
const platformCredential = "fixture-private-platform-cookie";
const platformOwner = "12345";
process.env.APP_PUBLIC_ORIGIN = site;
process.env.APP_INTERNAL_BASE_URL = backend;
process.env.APP_INTERNAL_TOKEN = token;

function track(provider: MusicProvider, key: string): Track {
  return {
    id: `${provider}:${Buffer.from(key).toString("base64url")}`,
    provider,
    providerTrackKey: key,
    title: `曲目 ${key}`,
    artists: ["测试艺人"],
    album: null,
    coverUrl: null,
    durationMs: 150_000,
    providerData: {},
  };
}

function playlist(
  provider: MusicProvider,
  id: string,
  title: string,
  members: PlatformPlaylist["members"] = [],
): PlatformPlaylist {
  return {
    provider,
    providerPlaylistId: id,
    providerOwnerUserId: platformOwner,
    globalCollectionId: null,
    title,
    description: "",
    coverUrl: null,
    members,
  };
}

function remote(
  track: Track,
  providerEntryId: string | null = null,
): PlatformPlaylist["members"][number] {
  return { track, providerEntryId, origin: "REMOTE" };
}

const input = {
  provider: "netease",
  providerPlaylistId: "23",
  requestId: "70590d64-ed01-4ed3-83fb-dc2ea997eb6e",
  includeFavorites: true,
};

function request(body?: object, bindingRevision = "1") {
  return new Request(
    site + "/api/v1/playlists/" + (body ? "import" : "remote?provider=netease"),
    {
      method: body ? "POST" : "GET",
      headers: {
        Cookie: "lunarchant_session=fixture-browser",
        Origin: site,
        "X-Account-Id": "1",
        "X-Session-Revision": "3",
        "X-Binding-Revision": bindingRevision,
        "X-Request-Id": requestId,
      },
      body: body ? JSON.stringify(body) : undefined,
    },
  );
}

function fixture(t: TestContext) {
  const provider = "netease";
  const account: AccountSummary = {
    id: "22",
    provider,
    providerUserId: platformOwner,
    nickname: "测试账号",
    avatarUrl: null,
    vip: false,
    authorizationStatus: "AUTHORIZED",
    credentialVersion: "1",
  };
  const session: SessionView = {
    user: {
      id: "1",
      username: "fixture_user",
      storageKey: "fe364453-f2ca-474c-b575-07dd6909ad9f",
    },
    bindingRevision: 1,

    accounts: [account],
    revision: 3,
  };

  const writes: unknown[] = [];
  const receipts: unknown[] = [];
  const credentials: string[] = [];
  const imports = new Map<string, unknown>();
  const details: string[] = [];
  const expired: unknown[] = [];
  const member = remote(track(provider, "123"));
  const selected = playlist(provider, "23", "我喜欢的音乐", [member, member]);
  const lists: RemoteList[] = ["10", "23"].map((id) => ({
    ...playlist(provider, id, "测试歌单"),
    trackCount: 2,
    isFavorite: id === "23",
  }));
  const platform: Parameters<typeof createPlaylistHandlers>[0] = {
    async readRemoteLists(input, userId) {
      assert.equal(input.credential, platformCredential);
      assert.equal(userId, platformOwner);
      return lists;
    },
    async readRemotePlaylist(_, list) {
      details.push(list.providerPlaylistId);
      return selected;
    },
  };
  t.mock.method(globalThis, "fetch", async (url: URL, init: RequestInit) => {
    assert.equal(url.origin, backend);
    const headers = new Headers(init.headers);
    assert.equal(headers.get("Authorization"), `Bearer ${token}`);
    assert.equal(headers.get("X-Session-Token"), "fixture-browser");
    assert.equal(headers.get("X-Request-Id"), requestId);
    const path = decodeURIComponent(url.pathname).replace("/internal/v1", "");

    if (path === "/session") return Response.json(session);
    assert.equal(headers.get("X-Account-Id"), "1");
    assert.equal(headers.get("X-Session-Revision"), "3");
    if (path === "/session/credential") {
      credentials.push(account.id);
      assert.equal(headers.get("X-Platform-Account-Id"), account.id);
      assert.equal(
        headers.get("X-Credential-Version"),
        account.credentialVersion,
      );
      assert.equal(url.search, "?provider=netease");
      return Response.json({
        accountId: account.id,
        provider,
        credentialVersion: account.credentialVersion,
        credential: platformCredential,
      });
    }
    assert.equal(init.method, "POST");
    const payload = JSON.parse(String(init.body));
    if (path === "/playlists/import/receipt") {
      receipts.push(payload);
      if (imports.has(payload.requestId))
        return Response.json(imports.get(payload.requestId));
      return new Response(null, { status: 204 });
    }
    if (path === "/session/credential/expire") {
      expired.push(payload);
      return new Response(null, { status: 204 });
    }
    assert.equal(path, "/playlists/import");
    writes.push(payload);
    const result = {
      playlist: { ...selected, id: String(10 + writes.length) },
      favoriteTrackIds: [member.track.id],
    };
    imports.set(payload.requestId, result);
    return Response.json(result);
  });
  return {
    handlers: createPlaylistHandlers(platform),
    receipts,
    credentials,
    account,
    details,
    expired,
    platform,
    lists,
    session,
    selected,
    writes,
  };
}

test("preview reads no members, imports fetch one list and preserve the idempotency key", async (t) => {
  const {
    handlers,
    details,
    lists,
    selected,
    writes,
    receipts,
    credentials,
    platform,
  } = fixture(t);
  const preview = await handlers.remote(request());
  assert.deepEqual(await preview.json(), { items: lists });
  assert.deepEqual(details, []);
  for (let i = 0; i < 2; i++) {
    const response = await handlers.import(
      request({ ...input, playlist: { title: "伪造" } }),
    );
    assert.equal(response.status, 200);
    assert.equal((await response.json()).playlist.id, "11");
    platform.readRemoteLists = async () => {
      throw new Error("upstream offline");
    };
  }
  assert.deepEqual(details, ["23"]);
  assert.deepEqual(credentials, ["22", "22"]); // preview + first import
  const receipt = { ...input, accountId: "22", credentialVersion: "1" };
  assert.deepEqual(receipts, [receipt, receipt]);
  const expected = {
    requestId: input.requestId,
    playlist: selected,
    includeFavorites: true,
    accountId: "22",
    credentialVersion: "1",
  };
  assert.deepEqual(writes, [expected]);
});

test("unlisted IDs, invalid request IDs and ordinary playlists with opt-in are rejected before details", async (t) => {
  const { handlers, details, writes } = fixture(t);
  for (const [body, status] of [
    [{ ...input, providerPlaylistId: "10" }, 400],
    [{ ...input, providerPlaylistId: "11" }, 404],
    [{ ...input, requestId: "invalid" }, 400],
  ] as const)
    assert.equal((await handlers.import(request(body))).status, status);
  assert.deepEqual(details, []);
  assert.deepEqual(writes, []);
});

test("missing or stale authorizations prevent imports and never expire another credential", async (t) => {
  const { handlers, session, account, writes, expired, platform, selected } =
    fixture(t);
  assert.equal((await handlers.import(request(input, "0"))).status, 409);
  platform.readRemotePlaylist = async () => {
    account.credentialVersion = "2";
    return selected;
  };
  assert.equal(
    (await (await handlers.import(request(input))).json()).code,
    "ACCOUNT_CHANGED",
  );
  session.accounts = [];
  assert.equal(
    (await (await handlers.remote(request())).json()).code,
    "PLATFORM_ACCOUNT_REQUIRED",
  );
  assert.deepEqual(writes, []);
  assert.deepEqual(expired, []);
});

test("incomplete details do not write, only explicit credential rejection expires a binding", async (t) => {
  const { handlers, platform, expired, writes } = fixture(t);
  platform.readRemotePlaylist = async () => {
    throw new PlatformError(502, "INCOMPLETE_PLAYLIST", "读取失败");
  };
  assert.equal((await handlers.import(request(input))).status, 502);
  assert.deepEqual(expired, []);
  platform.readRemotePlaylist = async () => {
    throw new PlatformError(409, "PLATFORM_REAUTH_REQUIRED", "授权失效");
  };
  assert.equal((await handlers.import(request(input))).status, 409);
  assert.deepEqual(expired, [{ accountId: "22", credentialVersion: "1" }]);
  assert.deepEqual(writes, []);
});

test("replays still check binding state and a new request creates a separate copy", async (t) => {
  const { handlers, account, writes, receipts, credentials } = fixture(t);
  assert.equal((await handlers.import(request(input))).status, 200);
  assert.equal((await handlers.import(request(input, "0"))).status, 409);
  account.authorizationStatus = "REAUTH_REQUIRED";
  assert.equal((await handlers.import(request(input))).status, 409);
  assert.equal(receipts.length, 1);
  account.authorizationStatus = "AUTHORIZED";
  const response = await handlers.import(
    request({ ...input, requestId: crypto.randomUUID() }),
  );
  assert.equal(response.status, 200);
  assert.equal((await response.json()).playlist.id, "12");
  assert.equal(receipts.length, 2);
  assert.equal(writes.length, 2);
  assert.equal(credentials.length, 2);
});
