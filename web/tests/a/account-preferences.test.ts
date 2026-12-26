import assert from "node:assert/strict";
import test from "node:test";
import {
  saveSettingsPatch,
  saveUiStatePatch,
} from "@/features/auth/accountPreferenceActions";
import { accountStore } from "@/features/auth/useAccountState";
import type {
  AccountSummary,
  SettingsData,
  UiStateData,
} from "@/shared/contracts";
import {
  defaultCloudSettings,
  normalizeCloudSettings,
  settingsForDisplay,
  themePresets,
} from "@/shared/lib/settingsState";
import { defaultRecommendActiveIndexes } from "@/shared/lib/uiState";

const binding: AccountSummary = {
  id: "11",
  provider: "kugou",
  providerUserId: "100",
  nickname: "测试账号",
  avatarUrl: null,
  vip: false,
  authorizationStatus: "AUTHORIZED",
  credentialVersion: "1",
};
const account = { accountId: "1", revision: 1 };
const globalBackground = "4076db32-210f-4631-9e3e-55fd89b10ca6";
const playerBackground = "4dd26cc8-a58c-484d-ba43-dda12d4e2960";

test("day mode restores the current preset without replacing custom colors", () => {
  const day = { themeMode: "day", accentColor: "#8b95a5" };
  const restored = normalizeCloudSettings({ appearance: day }).appearance;
  assert.equal(restored.accentColor, themePresets.day.accentColor);
  assert.equal(restored.textColor, themePresets.day.textColor);
  const custom = { ...day, accentColor: "#1166aa" };
  assert.equal(
    normalizeCloudSettings({ appearance: custom }).appearance.accentColor,
    custom.accentColor,
  );
  assert.equal(
    normalizeCloudSettings({ appearance: { ...day, textColor: "#212336" } })
      .appearance.accentColor,
    day.accentColor,
  );
});

function initialize() {
  accountStore.setState({
    session: {
      user: {
        id: "1",
        username: "fixture_user",
        storageKey: "fe364453-f2ca-474c-b575-07dd6909ad9f",
      },
      bindingRevision: 1,
      accounts: [binding],
      revision: 1,
    },
    generation: new AbortController().signal,
    isHydrated: true,
    isSwitching: false,
    playerData: {
      library: [],
      playlists: [],
      playback: { version: 0, data: null },
      settings: { version: 0, data: null },
      uiState: { version: 0, data: null },
    },
  });
}

test("serializes settings and applies field changes after a version conflict", async (t) => {
  initialize();
  const remoteSettings: SettingsData = {
    ...defaultCloudSettings,
    player: {
      ...defaultCloudSettings.player,
      background: {
        ...defaultCloudSettings.player.background,
        mode: "image",
        assetId: playerBackground,
      },
      lyricFontSize: 49,
    },
  };
  let version = 6;
  const writes: number[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (path: string, init: RequestInit) => {
      assert.equal(path, "/api/v1/me/settings");
      assert.equal(new Headers(init.headers).get("X-Account-Id"), "1");
      if (init.method !== "PUT")
        return Response.json({ version, data: remoteSettings });
      const { data, version: requestVersion } = JSON.parse(String(init.body));
      writes.push(requestVersion);
      if (requestVersion !== version) {
        return Response.json(
          {
            code: "STATE_VERSION_CONFLICT",
            message: "conflict",
            requestId: "fixture",
          },
          { status: 409 },
        );
      }
      return Response.json({ version: ++version, data });
    },
  );

  const changeBackground = saveSettingsPatch(account, (data) => ({
    ...data,
    appearance: {
      ...data.appearance,
      background: {
        ...data.appearance.background,
        mode: "image",
        assetId: globalBackground,
      },
    },
  }));
  const changeAccent = saveSettingsPatch(account, (data) => ({
    ...data,
    appearance: { ...data.appearance, accentColor: "#456789" },
  }));
  const [, latest] = await Promise.all([changeBackground, changeAccent]);
  assert.deepEqual(writes, [0, 6, 7]);
  assert.equal(latest.data?.appearance.background.assetId, globalBackground);
  assert.equal(latest.data?.appearance.accentColor, "#456789");
  assert.equal(latest.data?.player.background.assetId, playerBackground);
  assert.equal(latest.data?.player.lyricFontSize, 49);
});

test("unavailable device storage keeps page state in memory without cloud writes", async (t) => {
  initialize();
  const fetch = t.mock.method(globalThis, "fetch", async () => {
    throw new Error("unexpected request");
  });
  const scroll = saveUiStatePatch(account, (current) => ({
    ...current,
    scrollMemory: { ...current.scrollMemory, "page:/profile": 125 },
  }));
  const focus = saveUiStatePatch(account, (current) => ({
    ...current,
    recommendIndexesByProvider: {
      netease: { ...defaultRecommendActiveIndexes, vip: 3 },
    },
  }));
  await Promise.all([scroll, focus]);
  assert.equal(fetch.mock.callCount(), 0);
  const data: UiStateData = accountStore.getState().playerData!.uiState.data!;
  assert.deepEqual(data.scrollMemory, {
    "page:/profile": 125,
  });
  assert.equal(data.recommendIndexesByProvider?.netease?.vip, 3);
});

test("normalizes old video backgrounds and maps only owned asset references to display URLs", () => {
  const cloud = normalizeCloudSettings({
    appearance: {
      background: {
        mode: "video",
        videoPath: "local-only",
        assetId: globalBackground,
      },
    },
    player: {
      background: {
        mode: "image",
        imagePath: "local-only",
        assetId: playerBackground,
      },
    },
  });
  assert.equal(cloud.appearance.background.mode, "default");
  assert.equal(cloud.appearance.background.assetId, null);
  assert.equal(cloud.player.background.imagePath, null);
  assert.equal(
    settingsForDisplay(cloud).player.background.imagePath,
    "/api/v1/me/assets/" + playerBackground,
  );
});
