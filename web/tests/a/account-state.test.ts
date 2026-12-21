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
  store.setState({ favoriteTrackIds: ["kugou:AA"] });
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
  t.mock.method(globalThis, "fetch", async () => {
    if (++reads === 1) throw new TypeError("Network request failed");
    return Response.json(first);
  });

  const { refreshAccount } = store.getState();
  await assert.rejects(refreshAccount());
  assert.equal(store.getState().isHydrated, false);
  assert.match(store.getState().hydrationError ?? "", /登录状态加载失败/);
  await refreshAccount();
  const favoriteTrackIds = ["kugou:AA"];
  store.setState({ favoriteTrackIds });
  await refreshAccount();
  assert.equal(store.getState().isHydrated, true);
  assert.equal(store.getState().hydrationError, null);
  assert.equal(store.getState().isSwitching, false);
  assert.equal(store.getState().favoriteTrackIds, favoriteTrackIds);
});
