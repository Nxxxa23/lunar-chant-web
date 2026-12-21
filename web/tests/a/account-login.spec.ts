import { expect, test } from "@playwright/test";
import { interceptAccountData } from "./account-data-fixtures";
import type {
  AccountSummary,
  AuthAttempt,
  SessionView,
} from "@/shared/contracts";

const guest: SessionView = { activeAccount: null, accounts: [], revision: 0 };
const netease: AccountSummary = {
  id: "11",
  provider: "netease",
  providerUserId: "01",
  nickname: "测试网易云",
  avatarUrl: null,
  vip: false,
};
const kugou: AccountSummary = {
  ...netease,
  id: "22",
  provider: "kugou",
  providerUserId: "02",
  nickname: "测试酷狗",
};
const qq: AccountSummary = {
  ...netease,
  id: "33",
  provider: "qq",
  providerUserId: "03",
  nickname: "测试QQ",
};
const neteaseSession: SessionView = {
  activeAccount: netease,
  accounts: [netease],
  revision: 1,
};
const kugouSession: SessionView = {
  activeAccount: kugou,
  accounts: [kugou],
  revision: 1,
};
const qrUrl =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aAsUAAAAASUVORK5CYII=";
const accountRoutes = /\/api\/v1\/(?:auth\/attempts|session)(?:\/|$)/;

test.beforeEach(async ({ page }) => {
  await interceptAccountData(page);
  await page.route(/\/api\/v1\/(?:playlists|me\/library)$/, async (route) => {
    expect(route.request().headers()["x-account-id"]).toBeTruthy();
    expect(route.request().headers()["x-session-revision"]).toBeTruthy();
    await route.fulfill({ json: { items: [] } });
  });
  await page.route("**/api/v1/favorites", async (route) => {
    expect(route.request().headers()["x-account-id"]).toBeTruthy();
    expect(route.request().headers()["x-session-revision"]).toBeTruthy();
    await route.fulfill({ json: { trackIds: [] } });
  });
});

function attempt(
  id: string,
  status: AuthAttempt["status"],
  extra: Partial<AuthAttempt> = {},
): AuthAttempt {
  return {
    id,
    status,
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
    ...extra,
  };
}

test("QR polls immediately, shows confirmation and expiry, then returns to the current page", async ({
  page,
}) => {
  let sessionRead = false;
  let starts = 0;
  let polls = 0;
  await page.route(accountRoutes, async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/api/v1/session") {
      sessionRead = true;
      return route.fulfill({ json: guest });
    }
    if (pathname === "/api/v1/auth/attempts") {
      expect(sessionRead).toBe(true);
      expect(route.request().postDataJSON()).toEqual({
        provider: "netease",
        flow: "qr",
      });
      return route.fulfill({
        json: attempt(`qr-${++starts}`, "pending", {
          qrUrl,
          pollAfterMs: 1800,
        }),
      });
    }
    if (route.request().method() === "DELETE")
      return route.fulfill({ status: 204 });
    if (pathname.endsWith("/qr-1/poll")) {
      return route.fulfill({
        json: attempt("qr-1", ++polls === 1 ? "scanned" : "expired"),
      });
    }
    return route.fulfill({
      json: attempt("qr-2", "confirmed", { session: neteaseSession }),
    });
  });

  await page.goto("/");
  const dialog = page.getByRole("dialog", { name: "音乐账号登录" });
  await dialog.getByRole("button", { name: "网易云", exact: true }).click();
  await dialog.getByRole("button", { name: "扫码登录", exact: true }).click();
  await dialog.getByRole("button", { name: "生成二维码" }).click();
  await expect(dialog.getByAltText("网易云登录二维码")).toBeVisible();
  await expect(dialog.getByText("已扫码，请在手机上确认登录。")).toBeVisible();
  await expect(dialog.getByText("二维码已过期，请刷新后重试。")).toBeVisible();
  await dialog.getByRole("button", { name: "刷新二维码" }).click();
  await expect(dialog).toHaveCount(0);
  expect(new URL(page.url()).pathname).toBe("/");
  expect(polls).toBe(2);
});

test("changing the login method cancels QR and ignores a late confirmation", async ({
  page,
}) => {
  let pollStarted = false;
  let canceled = false;
  let releasePoll!: () => void;
  const heldPoll = new Promise<void>((resolve) => {
    releasePoll = resolve;
  });
  await page.route(accountRoutes, async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/api/v1/session") return route.fulfill({ json: guest });
    if (pathname === "/api/v1/auth/attempts") {
      return route.fulfill({
        json: attempt("old-qr", "pending", { qrUrl, pollAfterMs: 1800 }),
      });
    }
    if (route.request().method() === "DELETE") {
      expect(pathname).toBe("/api/v1/auth/attempts/old-qr");
      canceled = true;
      return route.fulfill({ status: 204 });
    }
    pollStarted = true;
    await heldPoll;
    return route.fulfill({
      json: attempt("old-qr", "confirmed", { session: neteaseSession }),
    });
  });

  await page.goto("/login");
  await page.getByRole("button", { name: "网易云", exact: true }).click();
  await page.getByRole("button", { name: "扫码登录", exact: true }).click();
  await page.getByRole("button", { name: "生成二维码" }).click();
  await expect.poll(() => pollStarted).toBe(true);
  const finishedPoll = page.waitForResponse("**/old-qr/poll");
  try {
    await page.getByRole("button", { name: "短信登录", exact: true }).click();
    await expect.poll(() => canceled).toBe(true);
  } finally {
    releasePoll();
  }
  await finishedPoll;
  await expect(
    page.getByRole("heading", { name: "选择音乐平台登录" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "前往音乐页" })).toBeVisible();
});

test("Kugou retries the slider after cancellation and sends only the public challenge result", async ({
  page,
}) => {
  await page.addInitScript(() => {
    let opens = 0;
    window.TencentCaptcha = class {
      constructor(
        private readonly appId: string,
        private readonly callback: (result: {
          ret: number;
          ticket?: string;
          randstr?: string;
        }) => void,
      ) {}
      show() {
        if (this.appId !== "fixture-app") throw new Error("Unexpected appId");
        if (++opens === 1) this.callback({ ret: 2 });
        else
          this.callback({
            ret: 0,
            ticket: "fixture-ticket",
            randstr: "fixture-rand",
          });
      }
    };
  });
  await page.route(accountRoutes, async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/api/v1/session") return route.fulfill({ json: guest });
    const payload = route.request().postDataJSON();
    if (pathname.endsWith("/challenge")) {
      expect(payload).toEqual({
        result: { ticket: "fixture-ticket", randstr: "fixture-rand" },
      });
      return route.fulfill({ json: attempt("kugou-sms", "sms_sent") });
    }
    if (pathname.endsWith("/verify")) {
      expect(payload).toEqual({ code: "123456" });
      return route.fulfill({
        json: attempt("kugou-sms", "confirmed", { session: kugouSession }),
      });
    }
    expect(payload).toEqual({
      provider: "kugou",
      flow: "sms",
      phone: "13800138000",
    });
    return route.fulfill({
      json: attempt("kugou-sms", "challenge_required", {
        challenge: { vType: 23, txAppId: "fixture-app" },
      }),
    });
  });

  await page.goto("/login");
  await page.getByPlaceholder("请输入绑定手机号").fill("13800138000");
  await page.getByRole("button", { name: "获取验证码" }).click();
  await expect(page.getByText("等待安全验证")).toBeVisible();
  await page.getByRole("button", { name: "打开滑块" }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "已取消或未完成腾讯滑块验证。" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "打开滑块" }).click();
  await expect(page.getByText("验证码已发送，请查看手机短信。")).toBeVisible();
  await page.getByPlaceholder("请输入短信验证码").fill("123456");
  await page.getByRole("button", { name: "登录酷狗" }).click();
  await expect(
    page.getByRole("heading", { name: "酷狗 已登录" }),
  ).toBeVisible();
});

test("Kugou SMS can proceed without a platform challenge", async ({ page }) => {
  const calls: string[] = [];
  await page.route(accountRoutes, async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/api/v1/session") return route.fulfill({ json: guest });
    calls.push(pathname);
    if (pathname === "/api/v1/auth/attempts") {
      expect(route.request().postDataJSON()).toEqual({
        provider: "kugou",
        flow: "sms",
        phone: "13800138000",
      });
      return route.fulfill({
        status: 201,
        json: attempt("direct-sms", "sms_sent"),
      });
    }
    expect(pathname).toBe("/api/v1/auth/attempts/direct-sms/verify");
    expect(route.request().postDataJSON()).toEqual({ code: "123456" });
    return route.fulfill({
      json: attempt("direct-sms", "confirmed", { session: kugouSession }),
    });
  });

  await page.goto("/login");
  await page.getByPlaceholder("请输入绑定手机号").fill("13800138000");
  await page.getByRole("button", { name: "获取验证码" }).click();
  await expect(page.getByText("验证码已发送，请查看手机短信。")).toBeVisible();
  await expect(page.getByRole("button", { name: "打开滑块" })).toHaveCount(0);
  await page.getByPlaceholder("请输入短信验证码").fill("123456");
  await page.getByRole("button", { name: "登录酷狗" }).click();
  await expect(
    page.getByRole("heading", { name: "酷狗 已登录" }),
  ).toBeVisible();
  expect(calls).toEqual([
    "/api/v1/auth/attempts",
    "/api/v1/auth/attempts/direct-sms/verify",
  ]);
});

test("Netease SMS retries a bad code and retains other saved accounts after unlinking", async ({
  page,
}) => {
  await page.route(accountRoutes, async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/api/v1/session") {
      return route.fulfill({ json: { ...guest, accounts: [qq], revision: 1 } });
    }
    if (pathname.endsWith("/active-account")) {
      expect(route.request().headers()["x-account-id"]).toBeUndefined();
      expect(route.request().headers()["x-session-revision"]).toBe("3");
      expect(route.request().postDataJSON()).toEqual({ accountId: qq.id });
      return route.fulfill({
        json: { activeAccount: qq, accounts: [qq], revision: 4 },
      });
    }
    if (pathname.endsWith("/accounts/11")) {
      expect(route.request().headers()["x-account-id"]).toBe(netease.id);
      expect(route.request().headers()["x-session-revision"]).toBe("2");
      return route.fulfill({
        json: { activeAccount: null, accounts: [qq], revision: 3 },
      });
    }
    const payload = route.request().postDataJSON();
    if (pathname.endsWith("/verify")) {
      if (payload.code !== "123456") {
        return route.fulfill({
          status: 400,
          json: {
            code: "INVALID_CODE",
            message: "短信验证码错误。",
            requestId: "fixture",
          },
        });
      }
      const session = {
        activeAccount: netease,
        accounts: [netease, qq],
        revision: 2,
      };
      return route.fulfill({
        json: attempt("netease-sms", "confirmed", { session }),
      });
    }
    expect(payload).toEqual({
      provider: "netease",
      flow: "sms",
      phone: "13800138000",
    });
    return route.fulfill({ json: attempt("netease-sms", "sms_sent") });
  });

  await page.goto("/login");
  await page.getByRole("button", { name: "网易云", exact: true }).click();
  await page.getByPlaceholder("请输入绑定手机号").fill("13800138000");
  await page.getByRole("button", { name: "获取验证码" }).click();
  await expect(page.getByText("网易云验证码已发送。")).toBeVisible();
  const code = page.getByPlaceholder("请输入短信验证码");
  const submit = page.getByRole("button", { name: "登录网易云" });
  await code.fill("123400");
  await submit.click();
  await expect(
    page.getByRole("alert").filter({ hasText: "短信验证码错误。" }),
  ).toBeVisible();
  await code.fill("123456");
  await submit.click();
  await expect(
    page.getByRole("heading", { name: "网易云 已登录" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "删除当前账号记录" }).click();
  await expect(
    page.getByRole("heading", { name: "选择音乐平台登录" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "QQ 音乐 - 测试QQ" }).click();
  await expect(
    page.getByRole("heading", { name: "QQ 音乐 已登录" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "QQ 音乐", exact: true }),
  ).toHaveCount(0);
});
