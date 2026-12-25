import assert from "node:assert/strict";
import test from "node:test";
import type { AccountSummary, Playlist, SessionView } from "@/shared/contracts";
import { createAccountStore } from "@/features/auth/useAccountState";

const kugou: AccountSummary = {
  id: "11",
  provider: "kugou",
  providerUserId: "10",
  nickname: "测试酷狗",
  avatarUrl: null,
  vip: false,
  authorizationStatus: "AUTHORIZED",
};
const netease: AccountSummary = {
  ...kugou,
  id: "22",
  provider: "netease",
  nickname: "测试网易云",
};
const first: SessionView = {
  user: { id: "1", username: "fixture_user" },
  bindingRevision: 1,
  activeAccount: kugou,
  accounts: [kugou, netease],
  revision: 1,
};
const removed: SessionView = {
  user: { id: "1", username: "fixture_user" },
  bindingRevision: 1,
  activeAccount: null,
  accounts: [netease],
  revision: 2,
};
const switched: SessionView = {
  user: { id: "1", username: "fixture_user" },
  bindingRevision: 1,
  activeAccount: netease,
  accounts: [netease],
  revision: 3,
};

function fixturePlaylist(account: AccountSummary): Playlist {
  return {
    id: account.id,
    provider: account.provider,
    providerPlaylistId: "platform-list",
    providerOwnerUserId: account.providerUserId,
    globalCollectionId: null,
    title: account.nickname,
    description: "",
    coverUrl: null,
    members: [],
    syncedAt: "2026-12-21T00:00:00Z",
  };
}

function readPlaylistDataFixture(path: string, init: RequestInit) {
  if (
    /^\/api\/v1\/(?:me\/(?:playback-state|profile|settings|ui-state)|history)(?:[/?]|$)/.test(
      path,
    )
  ) {
    const headers = new Headers(init.headers);
    const accountId = headers.get("X-Account-Id");
    assert.ok(accountId === kugou.id || accountId === netease.id);
    assert.equal(
      headers.get("X-Session-Revision"),
      accountId === kugou.id ? "1" : "3",
    );
    if (path.includes("/profile"))
      return Response.json({
        accountId,
        nickname: null,
        avatarUrl: null,
        avatarAssetId: null,
      });
    if (path.includes("/history?"))
      return Response.json({ items: [], nextCursor: null });
    if (path.includes("/summary"))
      return Response.json({
        listenedMs: 0,
        playCount: 0,
        topTracks: [],
        days: [],
      });
    return Response.json({ version: 0, data: null });
  }
  if (!["/api/v1/playlists", "/api/v1/me/library"].includes(path)) return;
  const headers = new Headers(init.headers);
  const accountId = headers.get("X-Account-Id");
  assert.ok(accountId === kugou.id || accountId === netease.id);
  assert.equal(
    headers.get("X-Session-Revision"),
    accountId === kugou.id ? "1" : "3",
  );
  return Response.json({
    items: path.endsWith("/playlists")
      ? [fixturePlaylist(accountId === kugou.id ? kugou : netease)]
      : [],
  });
}

test("session transitions ignore an old refresh and switch from an empty active account", async (t) => {
  const store = createAccountStore();
  let resolveOldRefresh!: (response: Response) => void;
  const oldRefresh = new Promise<Response>((resolve) => {
    resolveOldRefresh = resolve;
  });
  let resolveRemoval!: (response: Response) => void;
  const removing = new Promise<Response>((resolve) => {
    resolveRemoval = resolve;
  });
  let reads = 0;

  t.mock.method(
    globalThis,
    "fetch",
    async (path: string, init: RequestInit) => {
      const playlistData = readPlaylistDataFixture(path, init);
      if (playlistData) return playlistData;
      const headers = new Headers(init.headers);
      if (path === "/api/v1/favorites") {
        const accountId = headers.get("X-Account-Id");
        assert.ok(accountId === kugou.id || accountId === netease.id);
        assert.equal(
          headers.get("X-Session-Revision"),
          accountId === kugou.id ? "1" : "3",
        );
        return Response.json({
          trackIds: [accountId === kugou.id ? "kugou:AA" : "netease:MQ"],
        });
      }
      switch (init.method) {
        case "DELETE":
          if (path === "/api/v1/session") {
            assert.equal(headers.get("X-Account-Id"), netease.id);
            assert.equal(headers.get("X-Session-Revision"), "3");
            return new Response(null, { status: 204 });
          }
          assert.equal(path, "/api/v1/session/accounts/11");
          assert.equal(headers.get("X-Account-Id"), kugou.id);
          assert.equal(headers.get("X-Session-Revision"), "1");
          return removing;
        case "PUT":
          assert.equal(path, "/api/v1/session/active-account");
          assert.equal(headers.get("X-Account-Id"), null);
          assert.equal(headers.get("X-Session-Revision"), "2");
          assert.deepEqual(JSON.parse(String(init.body)), {
            accountId: netease.id,
          });
          return Response.json(switched);
        default:
          assert.equal(path, "/api/v1/session");
          return ++reads === 1 ? Response.json(first) : oldRefresh;
      }
    },
  );

  const { refreshAccount, removeAccount, switchAccount, logout } =
    store.getState();
  assert.equal(store.getState().isHydrated, false);
  const initialization = refreshAccount();
  assert.equal(refreshAccount(), initialization);
  await initialization;
  assert.equal(store.getState().isHydrated, true);
  assert.deepEqual(store.getState().favoriteTrackIds, ["kugou:AA"]);
  const stale = refreshAccount();
  assert.equal(store.getState().isSwitching, false);
  const removal = removeAccount(kugou.id);
  assert.equal(store.getState().isSwitching, true);
  assert.equal(refreshAccount(), removal);
  resolveRemoval(Response.json(removed));
  await removal;
  resolveOldRefresh(Response.json(first));
  await stale;
  assert.deepEqual(store.getState().session, removed);
  assert.deepEqual(store.getState().favoriteTrackIds, []);
  assert.equal(store.getState().playlistData, null);
  await switchAccount(netease.id);
  assert.deepEqual(store.getState().session, switched);
  assert.deepEqual(store.getState().favoriteTrackIds, ["netease:MQ"]);
  assert.deepEqual(store.getState().playlistData?.playlists, [
    fixturePlaylist(netease),
  ]);
  assert.equal(store.getState().isSwitching, false);
  await logout();
  assert.deepEqual(store.getState().session, {
    user: null,
    bindingRevision: 0,
    activeAccount: null,
    accounts: [],
    revision: 0,
  });
});

test("a failed initialization can retry and ordinary refresh keeps same-scope data", async (t) => {
  const store = createAccountStore();
  let reads = 0;
  t.mock.method(
    globalThis,
    "fetch",
    async (path: string, init: RequestInit) => {
      const playlistData = readPlaylistDataFixture(path, init);
      if (playlistData) return playlistData;
      if (path === "/api/v1/favorites")
        return Response.json({ trackIds: ["kugou:AA"] });
      if (++reads === 1) throw new TypeError("Network request failed");
      return Response.json(first);
    },
  );

  const { refreshAccount } = store.getState();
  await assert.rejects(refreshAccount());
  assert.equal(store.getState().isHydrated, false);
  assert.match(store.getState().hydrationError ?? "", /登录状态加载失败/);
  await refreshAccount();
  const { favoriteTrackIds } = store.getState();
  await refreshAccount();
  assert.equal(store.getState().isHydrated, true);
  assert.equal(store.getState().hydrationError, null);
  assert.equal(store.getState().isSwitching, false);
  assert.equal(store.getState().favoriteTrackIds, favoriteTrackIds);
});

test("a refresh requested after a favorite write reads again if an earlier response is still pending", async (t) => {
  const store = createAccountStore();
  let finishRead!: (response: Response) => void;
  let startedRead!: () => void;
  const pending = new Promise<Response>((resolve) => {
    finishRead = resolve;
  });
  const started = new Promise<void>((resolve) => {
    startedRead = resolve;
  });
  let favoriteReads = 0;
  t.mock.method(
    globalThis,
    "fetch",
    async (path: string, init: RequestInit) => {
      const playlistData = readPlaylistDataFixture(path, init);
      if (playlistData) return playlistData;
      if (path === "/api/v1/session") return Response.json(first);
      assert.equal(path, "/api/v1/favorites");
      favoriteReads++;
      if (favoriteReads === 2) {
        startedRead();
        return pending;
      }
      return Response.json({
        trackIds: favoriteReads === 1 ? [] : ["kugou:AA"],
      });
    },
  );

  const { refreshAccount } = store.getState();
  await refreshAccount();
  const earlier = refreshAccount();
  await started;
  const later = refreshAccount();
  finishRead(Response.json({ trackIds: [] }));
  await Promise.all([earlier, later]);
  assert.deepEqual(store.getState().favoriteTrackIds, ["kugou:AA"]);
  assert.equal(favoriteReads, 3);
});

test("an old favorites response cannot populate the newly selected account", async (t) => {
  const store = createAccountStore();
  let finishRead!: (response: Response) => void;
  let startedRead!: () => void;
  const pending = new Promise<Response>((resolve) => {
    finishRead = resolve;
  });
  const started = new Promise<void>((resolve) => {
    startedRead = resolve;
  });
  let favoriteReads = 0;
  t.mock.method(
    globalThis,
    "fetch",
    async (path: string, init: RequestInit) => {
      if (path === "/api/v1/session") return Response.json(first);
      if (path === "/api/v1/session/active-account")
        return Response.json(switched);
      const playlistData = readPlaylistDataFixture(path, init);
      if (playlistData) return playlistData;
      assert.equal(path, "/api/v1/favorites");
      const headers = new Headers(init.headers);
      if (headers.get("X-Account-Id") === netease.id) {
        assert.equal(headers.get("X-Session-Revision"), "3");
        return Response.json({ trackIds: ["netease:MQ"] });
      }
      assert.equal(headers.get("X-Session-Revision"), "1");
      if (++favoriteReads === 1)
        return Response.json({ trackIds: ["kugou:AA"] });
      startedRead();
      return pending;
    },
  );

  const { refreshAccount, switchAccount } = store.getState();
  await refreshAccount();
  const earlier = refreshAccount();
  await started;
  await switchAccount(netease.id);
  finishRead(Response.json({ trackIds: ["kugou:BB"] }));
  await earlier;
  assert.deepEqual(store.getState().session, switched);
  assert.deepEqual(store.getState().favoriteTrackIds, ["netease:MQ"]);
  assert.deepEqual(store.getState().playlistData?.playlists, [
    fixturePlaylist(netease),
  ]);
});

test("a confirmed playlist write stays visible when an earlier refresh finishes", async (t) => {
  const store = createAccountStore();
  let finishRead!: (response: Response) => void;
  let startRead!: () => void;
  const pending = new Promise<Response>((resolve) => {
    finishRead = resolve;
  });
  const started = new Promise<void>((resolve) => {
    startRead = resolve;
  });
  let playlistReads = 0;
  t.mock.method(
    globalThis,
    "fetch",
    async (path: string, init: RequestInit) => {
      if (path === "/api/v1/session") return Response.json(first);
      if (path === "/api/v1/favorites") return Response.json({ trackIds: [] });
      if (path === "/api/v1/playlists" && ++playlistReads === 2) {
        startRead();
        return pending;
      }
      return readPlaylistDataFixture(path, init);
    },
  );

  const { refreshAccount, publishPlaylistChange } = store.getState();
  await refreshAccount();
  const earlier = refreshAccount();
  await started;
  const newPlaylist = { ...fixturePlaylist(kugou), id: "new" };
  publishPlaylistChange(
    { accountId: kugou.id, revision: 1 },
    () => [newPlaylist],
    ["kugou:AA"],
  );
  finishRead(Response.json({ items: [fixturePlaylist(kugou)] }));
  await earlier;
  assert.deepEqual(store.getState().playlistData?.playlists, [newPlaylist]);
  assert.deepEqual(store.getState().favoriteTrackIds, ["kugou:AA"]);
});

test("a failed switched-account batch stays isolated until all resources can be retried", async (t) => {
  const store = createAccountStore();
  let active = first;
  let reportErrors = true;
  t.mock.method(
    globalThis,
    "fetch",
    async (path: string, init: RequestInit) => {
      if (path === "/api/v1/session") return Response.json(active);
      if (path === "/api/v1/session/active-account") {
        active = switched;
        return Response.json(switched);
      }
      if (
        path === "/api/v1/me/ui-state" &&
        active === switched &&
        reportErrors
      ) {
        return Response.json(
          {
            code: "SERVICE_UNAVAILABLE",
            message: "无法读取界面记忆",
            requestId: "fixture",
          },
          { status: 503 },
        );
      }
      if (path === "/api/v1/favorites") return Response.json({ trackIds: [] });
      return readPlaylistDataFixture(path, init);
    },
  );

  const { refreshAccount, switchAccount } = store.getState();
  await refreshAccount();
  const oldGeneration = store.getState().generation;
  assert.equal(store.getState().profile?.accountId, kugou.id);
  await switchAccount(netease.id);
  assert.equal(oldGeneration.aborted, true);
  assert.equal(store.getState().isHydrated, true);
  assert.equal(store.getState().session.activeAccount?.id, netease.id);
  assert.equal(store.getState().profile, null);
  assert.equal(store.getState().playerData, null);
  assert.match(store.getState().accountDataError ?? "", /无法读取界面记忆/);

  reportErrors = false;
  await refreshAccount();
  assert.equal(store.getState().isHydrated, true);
  assert.equal(store.getState().profile?.accountId, netease.id);
  assert.deepEqual(store.getState().playerData?.playback, {
    version: 0,
    data: null,
  });
  assert.deepEqual(store.getState().playerData?.playlists, [
    fixturePlaylist(netease),
  ]);
});
