import assert from "node:assert/strict";
import test from "node:test";
import { importProfile } from "@/features/profile/profileStore";
import { accountStore } from "@/features/auth/useAccountState";
import {
  deleteSearch,
  getSearchHistory,
  recordSearch,
} from "@/features/search/searchApi";
import {
  importPlaylist,
  readRemoteLists,
} from "@/features/favorites/remotePlaylistApi";
import { normalizeUiState } from "@/shared/lib/uiState";
import type { PlaylistImport, SessionView } from "@/shared/contracts";
import sample from "./http.json";

const account = { accountId: "1", revision: 4 };
function login() {
  const session = structuredClone(sample.accountSession) as SessionView;
  accountStore.setState({
    session,
    isHydrated: true,
    generation: new AbortController().signal,
  });
  return session;
}

test("history writes and a following read respect user action order", async (t) => {
  login();
  const requests: string[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (path: string, init: RequestInit) => {
      if (init.method === "POST")
        await new Promise((resolve) => setTimeout(resolve, 20));
      requests.push((init.method ?? "GET") + " " + path);
      return Response.json({ items: [] });
    },
  );
  await Promise.all([
    recordSearch(account, "一 & 二"),
    deleteSearch(account, "一 & 二"),
    getSearchHistory(account),
  ]);
  assert.deepEqual(requests, [
    "POST /api/v1/me/search-history",
    "DELETE /api/v1/me/search-history?q=%E4%B8%80+%26+%E4%BA%8C",
    "GET /api/v1/me/search-history",
  ]);
});

test("a stale playlist selection cannot follow a binding to another identity", async (t) => {
  const session = login();
  const revisions: string[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (path: string, init: RequestInit) => {
      revisions.push(new Headers(init.headers).get("X-Binding-Revision")!);
      return Response.json(
        path.includes("/remote") ? { items: [] } : sample.imported,
      );
    },
  );
  await readRemoteLists(account, "netease");
  const input = sample.importRequest as PlaylistImport;
  const original = session.accounts[0];
  accountStore.setState({
    session: {
      ...session,
      bindingRevision: 3,
      accounts: [{ ...original, credentialVersion: "2" }],
    },
  });
  await importPlaylist(account, input, original.id);
  accountStore.setState({
    session: {
      ...session,
      bindingRevision: 5,
      accounts: [{ ...original, id: "13", providerUserId: "88" }],
    },
  });
  await assert.rejects(
    importPlaylist(account, input, original.id),
    /平台授权已变更/,
  );
  assert.deepEqual(revisions, ["2", "3"]);
});

test("device view choices and section positions are independent", () => {
  const ui = normalizeUiState({
    recommendProvider: "netease",
    searchProvider: "kugou",
    rankingProvider: "netease",
    recommendIndexesByProvider: {
      netease: { vip: 3 },
      kugou: { vip: 7, trend: -5 },
      other: { vip: 9 },
    },
  });
  assert.equal(ui.searchProvider, "kugou");
  assert.equal(ui.recommendProvider, "netease");
  assert.equal(ui.rankingProvider, "netease");
  assert.deepEqual(ui.recommendIndexesByProvider, {
    netease: { vip: 3, private: 0, treasure: 0, trend: 0 },
    kugou: { vip: 7, private: 0, treasure: 0, trend: 0 },
  });
});

test("uses committed import membership without requiring an extra favorites read", async (t) => {
  login();
  const fetch = t.mock.method(globalThis, "fetch", async (path: string) => {
    if (path !== "/api/v1/playlists/import")
      return Response.json({}, { status: 503 });
    return Response.json({
      ...sample.imported,
      favoriteTrackIds: [sample.track.id],
    });
  });
  const result = await importPlaylist(
    account,
    { ...sample.importRequest, includeFavorites: true } as PlaylistImport,
    "11",
  );
  assert.equal(result.playlist.id, sample.imported.playlist.id);
  assert.deepEqual(accountStore.getState().favoriteTrackIds, [sample.track.id]);
  assert.equal(fetch.mock.callCount(), 1);
});

test("profile import pins the revision at confirmation even when the operation runs later", async (t) => {
  const session = login();
  let revision: string | null = null;
  t.mock.method(
    globalThis,
    "fetch",
    async (_path: string, init: RequestInit) => {
      revision = new Headers(init.headers).get("X-Binding-Revision");
      return Response.json({ accountId: "1", nickname: "Luna" });
    },
  );
  const task = importProfile(account, {
    provider: "netease",
    nickname: true,
    avatar: false,
  });
  accountStore.setState({
    session: { ...session, bindingRevision: session.bindingRevision + 2 },
  });
  await task;
  assert.equal(revision, String(session.bindingRevision));
});
