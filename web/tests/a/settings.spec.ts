import { expect, test, type Page } from "@playwright/test";
import type {
  AccountSummary,
  SettingsData,
  Versioned,
} from "@/shared/contracts";
import { defaultCloudSettings } from "@/shared/lib/settingsState";
import { interceptAccountData } from "./account-data-fixtures";

const account: AccountSummary = {
  id: "11",
  provider: "kugou",
  providerUserId: "100",
  nickname: "测试账号",
  avatarUrl: null,
  vip: false,
  authorizationStatus: "AUTHORIZED",
  credentialVersion: "1",
};
const assetId = "4076db32-210f-4631-9e3e-55fd89b10ca6";
const image = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNI07gEAAJYAWEP/InYAAAAAElFTkSuQmCC",
  "base64",
);

async function backgroundColorDifference(page: Page) {
  // 左上角没有页面控件，测量背景图和主题遮罩叠加后的颜色。
  const pixel = await page.screenshot({
    clip: { x: 2, y: 2, width: 1, height: 1 },
  });
  return page.evaluate(async (png) => {
    const sample = new Image();
    sample.src = "data:image/png;base64," + png;
    await sample.decode();
    const context = document.createElement("canvas").getContext("2d")!;
    context.drawImage(sample, 0, 0);
    const [red, , blue] = context.getImageData(0, 0, 1, 1).data;
    return blue - red;
  }, pixel.toString("base64"));
}

test("previews settings, restores them in a fresh browser context and resets to the desktop defaults", async ({
  page,
  browser,
  baseURL,
}) => {
  let cloud: Versioned<SettingsData> = { version: 0, data: null };
  async function intercept(tab: Page) {
    await interceptAccountData(tab);
    await tab.route("**/api/v1/music/membership?*", (route) =>
      route.fulfill({ json: { tier: "none" } }),
    );
    await tab.route("**/api/v1/session", (route) =>
      route.fulfill({
        json: {
          user: {
            id: "1",
            username: "fixture_user",
            storageKey: "fe364453-f2ca-474c-b575-07dd6909ad9f",
          },
          bindingRevision: 1,
          accounts: [account],
          revision: 1,
        },
      }),
    );
    await tab.route(/\/api\/v1\/(?:playlists|favorites)$/, (route) =>
      route.fulfill({
        json: { items: [], trackIds: [] },
      }),
    );
    await tab.route("**/api/v1/me/settings", (route) => {
      if (route.request().method() === "GET")
        return route.fulfill({ json: cloud });
      const input = route.request().postDataJSON() as Versioned<SettingsData>;
      expect(input.version).toBe(cloud.version);
      cloud = { version: input.version + 1, data: input.data };
      return route.fulfill({ json: cloud });
    });
    await tab.route("**/api/v1/me/assets/*", async (route) => {
      if (route.request().method() === "GET")
        return route.fulfill({ body: image, contentType: "image/png" });
      expect(route.request().url()).toContain("/assets/background");
      return route.fulfill({
        status: 201,
        json: {
          assetId,
          kind: "background",
          url: "/api/v1/me/assets/" + assetId,
        },
      });
    });
  }
  await intercept(page);
  await page.goto("/settings");
  const qqQuality = page.getByRole("group", { name: "QQ音乐", exact: true });
  await expect(qqQuality.getByRole("radio", { name: "自动" })).toBeChecked();
  await qqQuality.getByRole("radio", { name: "高品质" }).check();
  await expect.poll(() => cloud.data?.playbackQuality).toEqual({ qq: "320" });
  await expect(qqQuality).toContainText("无损、Hi-Res和臻品系列尚未开放选择");
  await page.getByRole("button", { name: "白天", exact: true }).click();
  await expect(page.locator("html")).toHaveCSS("--color-bg", "#f5f8fc");
  const day = page.getByRole("button", { name: "白天", exact: true });
  await expect(day).toHaveAttribute("aria-pressed", "true");
  await expect(day).toHaveCSS("background-color", "rgb(245, 248, 252)");
  await expect(page.locator("html")).toHaveCSS("--color-accent", "#25639a");
  await expect(page.locator("html")).toHaveCSS("--color-danger", "#ab2231");
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "导入图片" }).click();
  await (
    await chooser
  ).setFiles({ name: "test.png", mimeType: "image/png", buffer: image });
  await expect
    .poll(() => cloud.data?.appearance.background.assetId)
    .toBe(assetId);
  const opacity = page.getByRole("slider", { name: /自定义背景不透明度/ });
  await expect(opacity).toBeEnabled();
  await expect(opacity).toHaveValue("0.42");
  const background = page.locator(`img[src$="/api/v1/me/assets/${assetId}"]`);
  await expect(background).toHaveCSS("opacity", "0.42");
  await opacity.press("Home");
  await expect(background).toHaveCSS("opacity", "0.1");
  const lowVisibility = await backgroundColorDifference(page);
  await opacity.press("End");
  await expect(background).toHaveCSS("opacity", "1");
  await expect
    .poll(() => backgroundColorDifference(page))
    .toBeGreaterThan(lowVisibility + 40);

  await page.getByRole("button", { name: "夜间", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute(
    "data-appearance",
    "night",
  );
  await expect.poll(() => backgroundColorDifference(page)).toBeGreaterThan(45);
  await day.click();
  await expect.poll(() => cloud.data?.appearance.themeMode).toBe("day");

  const otherContext = await browser.newContext({ baseURL });
  try {
    const other = await otherContext.newPage();
    await intercept(other);
    await other.goto("/settings");
    await expect(
      other
        .getByRole("group", { name: "QQ音乐", exact: true })
        .getByRole("radio", { name: "高品质" }),
    ).toBeChecked();
    await expect(other.locator("html")).toHaveCSS("--color-bg", "#f5f8fc");
    await expect(
      other.getByRole("slider", { name: /自定义背景不透明度/ }),
    ).toHaveValue("1");
    await other.getByRole("button", { name: "重置设置" }).click();
    await expect.poll(() => cloud.data).toEqual(defaultCloudSettings);
    await expect(other.locator("html")).toHaveCSS("--color-bg", "#070a10");
    await expect(other.locator("html")).toHaveCSS("--color-danger", "#ffd6d6");
    await expect(
      other.getByRole("slider", { name: /自定义背景不透明度/ }),
    ).toBeDisabled();
  } finally {
    await otherContext.close();
  }
});
