import assert from "node:assert/strict";
import test from "node:test";
import type { AccountSummary, SessionView } from "@/shared/contracts";
import { createAccountStore } from "@/features/auth/useAccountState";

const kugou: AccountSummary = {
  id: "11",
  provider: "kugou",
  providerUserId: "10",
  nickname: "测试酷狗",
  avatarUrl: null,
  vip: false,
};
const netease: AccountSummary = {
  ...kugou,
  id: "22",
  provider: "netease",
  nickname: "测试网易云",
};
const first: SessionView = {
  activeAccount: kugou,
  accounts: [kugou, netease],
  revision: 1,
};
const removed: SessionView = {
  activeAccount: null,
  accounts: [netease],
  revision: 2,
};
const switched: SessionView = {
  activeAccount: netease,
  accounts: [netease],
  revision: 3,
};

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
  await switchAccount(netease.id);
  assert.deepEqual(store.getState().session, switched);
  assert.deepEqual(store.getState().favoriteTrackIds, ["netease:MQ"]);
  assert.equal(store.getState().isSwitching, false);
  await logout();
  assert.deepEqual(store.getState().session, {
    activeAccount: null,
    accounts: [],
    revision: 0,
  });
});

test("a failed initialization can retry and ordinary refresh keeps same-scope data", async (t) => {
  const store = createAccountStore();
  let reads = 0;
  t.mock.method(globalThis, "fetch", async (path: string) => {
    if (path === "/api/v1/favorites")
      return Response.json({ trackIds: ["kugou:AA"] });
    if (++reads === 1) throw new TypeError("Network request failed");
    return Response.json(first);
  });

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
  t.mock.method(globalThis, "fetch", async (path: string) => {
    if (path === "/api/v1/session") return Response.json(first);
    assert.equal(path, "/api/v1/favorites");
    favoriteReads++;
    if (favoriteReads === 2) {
      startedRead();
      return pending;
    }
    return Response.json({ trackIds: favoriteReads === 1 ? [] : ["kugou:AA"] });
  });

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
});
