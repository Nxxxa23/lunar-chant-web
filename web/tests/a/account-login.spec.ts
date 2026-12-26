import { expect, test } from "@playwright/test";
import { interceptAccountData } from "./account-data-fixtures";
import type {
  AccountSummary,
  AuthAttempt,
  SessionView,
  Track,
} from "@/shared/contracts";

const guest: SessionView = {
  user: null,
  bindingRevision: 0,
  accounts: [],
  revision: 0,
};
const signedIn: SessionView = {
  ...guest,
  user: {
    id: "1",
    username: "moonlistener",
    storageKey: "fe364453-f2ca-474c-b575-07dd6909ad9f",
  },
  revision: 1,
};
const netease: AccountSummary = {
  id: "11",
  provider: "netease",
  providerUserId: "01",
  nickname: "测试网易云",
  avatarUrl: null,
  vip: false,
  authorizationStatus: "AUTHORIZED",
  credentialVersion: "1",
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
  ...signedIn,
  accounts: [netease],
  bindingRevision: 1,
  revision: 1,
};
const kugouSession: SessionView = {
  ...signedIn,
  accounts: [kugou],
  bindingRevision: 1,
  revision: 1,
};
const qrUrl =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aAsUAAAAASUVORK5CYII=";
test("registration keeps labels and validation focus after switching forms", async ({
  page,
}) => {
  await page.route("**/api/v1/session", (route) =>
    route.fulfill({ json: guest }),
  );
  await page.goto("/login");
  await page.getByRole("link", { name: "注册" }).click();
  const form = page.getByRole("form", { name: "注册账号" });
  const username = form.getByRole("textbox", { name: "用户名", exact: true });
  const password = form.getByLabel("密码", { exact: true });
  await expect(username).toHaveAccessibleDescription(/4至32/);
  await expect(password).toHaveAccessibleDescription(/10至128/);
  await username.fill("_invalid");
  await password.fill("short");
  await form.getByLabel("确认密码").fill("different");
  const submit = form.getByRole("button", { name: "注册" });
  await submit.click();
  await expect(username).toBeFocused();
  await username.fill("moonlistener");
  await expect(form.getByRole("alert")).toHaveCount(0);
  await submit.click();
  await expect(password).toBeFocused();
  await password.fill("fixture password");
  await submit.click();
  await expect(form.getByLabel("确认密码")).toBeFocused();
  await form.getByRole("link", { name: "登录" }).click();
  const login = page.getByRole("form", { name: "登录" });
  await expect(
    login.getByRole("textbox", { name: "用户名", exact: true }),
  ).toBeVisible();
});

test("a visitor can register and return to the original path without platform requests", async ({
  page,
}) => {
  let current = guest;
  const platformCalls: string[] = [];
  await page.route("**/api/v1/session", (route) =>
    route.fulfill({ json: current }),
  );
  await page.route("**/api/v1/auth/register", (route) => {
    expect(route.request().postDataJSON()).toEqual({
      username: "moonlistener",
      password: "fixture password",
    });
    current = signedIn;
    return route.fulfill({ status: 201, json: current });
  });
  await page.route("**/api/v1/music/**", (route) => {
    platformCalls.push(route.request().url());
    return route.fulfill({ json: {} });
  });
  await page.goto("/favorites");
  await expect(page).toHaveURL(/\/login\?next=%2Ffavorites$/);
  await expect(
    page.getByRole("button", { name: "登录", exact: true }),
  ).toHaveCSS("color", "rgb(7, 10, 16)");
  await page.getByRole("link", { name: "注册" }).click();
  const form = page.getByRole("form", { name: "注册账号" });
  await form.getByLabel("用户名").fill("moonlistener");
  await form.getByLabel("密码", { exact: true }).fill("fixture password");
  await form.getByLabel("确认密码").fill("fixture password");
  const submit = form.getByRole("button", { name: "注册" });
  await form.getByRole("heading").hover();
  await expect(submit).toHaveCSS("background-color", "rgb(246, 247, 251)");
  await expect(submit).toHaveCSS("color", "rgb(7, 10, 16)");
  await submit.hover();
  await expect(submit).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await expect(submit).toHaveCSS("color", "rgb(7, 10, 16)");
  await submit.click();
  await expect(page).toHaveURL(/\/favorites$/);
  await expect(page.getByRole("button", { name: "新建歌单" })).toBeEnabled();
  await page.getByRole("link", { name: "推荐", exact: true }).click();
  await page.getByRole("link", { name: "绑定音乐账号" }).click();
  await expect(page).toHaveURL(/\/profile#music-accounts$/);
  await expect(page.getByRole("heading", { name: "个人主页" })).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "账号与音乐平台" }),
  ).toBeInViewport();
  const qqAccount = page.getByRole("article", { name: "QQ 音乐", exact: true });
  await expect(qqAccount).toContainText("扫码绑定暂未开放");
  await qqAccount.getByRole("button", { name: "授权说明" }).click();
  const qqAuthorization = page.getByRole("dialog", { name: "QQ音乐授权" });
  await expect(qqAuthorization).toContainText("手机QQ和微信扫码绑定暂不可用");
  await page.keyboard.press("Escape");
  await expect(qqAuthorization).toHaveCount(0);
  expect(platformCalls).toEqual([]);
});

for (const speed of ["ready", "slow"] as const) {
  test(`successful login enters recommendations with a ${speed} response`, async ({
    page,
  }) => {
    let current = guest;
    let requests = 0;
    let releaseRecommendations!: () => void;
    const recommendations = new Promise<void>((resolve) => {
      releaseRecommendations = resolve;
    });
    const track: Track = {
      id: "netease:MTIz",
      provider: "netease",
      providerTrackKey: "123",
      title: "登录后的测试推荐",
      artists: [],
      album: null,
      coverUrl: null,
      durationMs: 40_000,
      providerData: {},
    };
    await page.route("**/api/v1/session", (route) =>
      route.fulfill({ json: current }),
    );
    await page.route("**/api/v1/auth/login", (route) => {
      expect(route.request().postDataJSON()).toEqual({
        username: "moonlistener",
        password: "fixture password",
        rememberMe: speed === "ready",
      });
      current = neteaseSession;
      return route.fulfill({ json: current });
    });
    await page.route("**/api/v1/music/recommendations**", async (route) => {
      expect(route.request().headers()["x-account-id"]).toBe("1");
      requests += 1;
      if (speed === "slow") await recommendations;
      await route.fulfill({
        json: { sections: [{ key: "vip", items: [track] }] },
      });
    });

    await page.goto(speed === "ready" ? "/login?next=%2Fregister" : "/login");
    const form = page.getByRole("form", { name: "登录" });
    await form.getByLabel("用户名").fill("moonlistener");
    await form.getByLabel("密码", { exact: true }).fill("fixture password");
    const rememberMe = form.getByRole("checkbox", { name: "自动登录" });
    await expect(rememberMe).not.toBeChecked();
    if (speed === "ready") await rememberMe.check();
    await form.getByRole("button", { name: "登录", exact: true }).click();

    try {
      await expect(page).toHaveURL(/\/$/);
      if (speed === "slow") {
        await expect(
          page.getByRole("status").filter({ hasText: "正在加载推荐内容" }),
        ).toBeAttached();
        expect(requests).toBe(1);
      }
    } finally {
      releaseRecommendations();
    }
    await expect(page.getByText(track.title, { exact: true })).toBeVisible();
    expect(requests).toBe(1);
  });
}

const accountRoutes = /\/api\/v1\/(?:auth\/attempts|session)(?:\/|$)/;

test.beforeEach(async ({ page }) => {
  await interceptAccountData(page);
  await page.route("**/api/v1/music/membership?*", (route) => {
    const provider = new URL(route.request().url()).searchParams.get(
      "provider",
    );
    return route.fulfill({
      json: { tier: provider === "netease" ? "netease-vip" : "none" },
    });
  });
  await page.route(/\/api\/v1\/(?:playlists)$/, async (route) => {
    expect(route.request().headers()["x-account-id"]).toBeTruthy();
    expect(route.request().headers()["x-session-revision"]).toBeTruthy();
    await route.fulfill({ json: { items: [] } });
  });
  await page.route("**/api/v1/favorites", async (route) => {
    expect(route.request().headers()["x-account-id"]).toBeTruthy();
    expect(route.request().headers()["x-session-revision"]).toBeTruthy();
    await route.fulfill({ json: { items: [], trackIds: [] } });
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

test("QQ switches scan channels, discards the old confirmation and renews the selected channel", async ({
  page,
}) => {
  const availableSession = { ...signedIn, qqAuthorizationAvailable: true };
  const confirmed = { ...availableSession, accounts: [qq], bindingRevision: 1 };
  const stale = {
    ...confirmed,
    accounts: [{ ...qq, nickname: "旧二维码结果" }],
  };
  const starts: unknown[] = [];
  const canceled: string[] = [];
  let releaseQq!: () => void;
  let qqPolling = false;
  let finishWechat = false;
  const holdQq = new Promise<void>((resolve) => {
    releaseQq = resolve;
  });

  await page.route(accountRoutes, async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/api/v1/session")
      return route.fulfill({ json: availableSession });
    if (pathname === "/api/v1/auth/attempts") {
      starts.push(route.request().postDataJSON());
      return route.fulfill({
        json: attempt("scan-" + starts.length, "pending", {
          qrUrl,
          pollAfterMs: 100,
        }),
      });
    }
    if (route.request().method() === "DELETE") {
      canceled.push(pathname);
      return route.fulfill({ status: 204 });
    }
    if (pathname.endsWith("/scan-1/poll")) {
      qqPolling = true;
      await holdQq;
      return route.fulfill({
        json: attempt("scan-1", "confirmed", { session: stale }),
      });
    }
    if (pathname.endsWith("/scan-2/poll")) {
      return route.fulfill({
        status: 404,
        json: {
          code: "RESOURCE_NOT_FOUND",
          message: "扫码尝试已失效",
          requestId: "fixture",
        },
      });
    }
    return route.fulfill({
      json: finishWechat
        ? attempt("scan-3", "confirmed", { session: confirmed })
        : attempt("scan-3", "scanned", { pollAfterMs: 100 }),
    });
  });

  await page.goto("/profile#music-accounts");
  await page.getByRole("button", { name: "绑定QQ 音乐", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "绑定QQ 音乐" });
  await expect(
    dialog.getByRole("button", { name: "手机QQ扫码", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await dialog.getByRole("button", { name: "生成二维码", exact: true }).click();
  await expect(dialog.getByAltText("手机QQ授权二维码")).toBeVisible();
  await expect.poll(() => qqPolling).toBe(true);
  try {
    await dialog.getByRole("button", { name: "微信扫码", exact: true }).click();
    await expect(dialog.getByAltText("手机QQ授权二维码")).toHaveCount(0);
    await expect(dialog.getByAltText("微信授权二维码")).toBeVisible();
    await expect.poll(() => canceled).toContain("/api/v1/auth/attempts/scan-1");
    await expect
      .poll(() => starts)
      .toEqual([
        { provider: "qq", flow: "qr", channel: "qq" },
        { provider: "qq", flow: "qr", channel: "wechat" },
        { provider: "qq", flow: "qr", channel: "wechat" },
      ]);
  } finally {
    releaseQq();
  }
  await expect(dialog.getByText("已扫码，请在手机上确认授权。")).toBeVisible();
  await expect(page.getByText("旧二维码结果", { exact: false })).toHaveCount(0);
  finishWechat = true;
  await expect(
    page.getByRole("article", { name: "QQ 音乐 · 测试QQ" }),
  ).toBeVisible();
  await expect(dialog).toHaveCount(0);
});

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
      return route.fulfill({ json: signedIn });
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
      if (++polls === 1) {
        return route.fulfill({
          status: 502,
          json: {
            code: "UPSTREAM_UNAVAILABLE",
            message: "暂时无法连接音乐平台",
            requestId: "qr-fixture",
          },
        });
      }
      return route.fulfill({
        json: attempt("qr-1", polls === 2 ? "scanned" : "expired"),
      });
    }
    return route.fulfill({
      json: attempt("qr-2", "confirmed", { session: neteaseSession }),
    });
  });

  await page.goto("/settings/accounts");
  await page.getByRole("button", { name: "绑定网易云", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "绑定网易云" });
  await dialog.getByRole("button", { name: "扫码授权", exact: true }).click();
  await dialog.getByRole("button", { name: "生成二维码" }).click();
  await expect(dialog.getByAltText("网易云授权二维码")).toBeVisible();
  await expect(
    dialog.getByText("网易云响应中断，正在重试扫码状态。"),
  ).toBeVisible();
  await expect(dialog.getByText("已扫码，请在手机上确认授权。")).toBeVisible();
  await expect(dialog.getByText("二维码已过期，请刷新后重试。")).toBeVisible();
  await dialog.getByRole("button", { name: "刷新二维码" }).click();
  const notice = page
    .getByRole("region", { name: "操作提示" })
    .getByRole("status")
    .filter({ hasText: "网易云绑定成功。" });
  await expect(notice).toBeVisible();
  await expect(dialog).toHaveCount(0);
  await expect(
    page
      .getByRole("region", { name: "账号与音乐平台" })
      .getByText("网易云绑定成功。"),
  ).toHaveCount(0);
  await notice.getByRole("button", { name: "关闭提示" }).click();
  await expect(notice).toHaveCount(0);
  await expect(page).toHaveURL(/\/profile#music-accounts$/);
  expect(polls).toBe(3);
});

test("opening and dismissing the binding dialog preserves the page position and resets the form", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  let canceled = false;
  await page.route(accountRoutes, (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/api/v1/session")
      return route.fulfill({ json: signedIn });
    if (route.request().method() === "DELETE") {
      expect(pathname).toBe("/api/v1/auth/attempts/dismissed-sms");
      canceled = true;
      return route.fulfill({ status: 204 });
    }
    return route.fulfill({ json: attempt("dismissed-sms", "sms_sent") });
  });
  await page.goto("/profile#music-accounts");
  const trigger = page.getByRole("button", { name: "绑定网易云", exact: true });
  const section = page.getByRole("region", { name: "账号与音乐平台" });
  await trigger.scrollIntoViewIfNeeded();
  const initialLayout = await section.evaluate((element) => ({
    top: element.getBoundingClientRect().top,
    height: element.getBoundingClientRect().height,
  }));
  await trigger.press("Enter");
  const dialog = page.getByRole("dialog", { name: "绑定网易云" });
  await expect(dialog).toBeVisible();
  expect(await dialog.evaluate((element) => element.matches(":modal"))).toBe(
    true,
  );
  expect(await dialog.evaluate((element) => element.getAnimations())).toEqual(
    [],
  );
  expect(
    await section.evaluate((element) => ({
      top: element.getBoundingClientRect().top,
      height: element.getBoundingClientRect().height,
    })),
  ).toEqual(initialLayout);
  await dialog.getByPlaceholder("请输入绑定手机号").fill("13800138000");
  await dialog.getByRole("button", { name: "获取验证码" }).click();
  await expect(dialog.getByText("网易云验证码已发送。")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect.poll(() => canceled).toBe(true);
  await trigger.click();
  await expect(dialog.getByPlaceholder("请输入绑定手机号")).toHaveValue("");
  await dialog.getByRole("button", { name: "关闭" }).click();
  await expect(dialog).toBeHidden();
});

test("a lost server-side QR attempt is renewed once", async ({ page }) => {
  let starts = 0;
  await page.route(accountRoutes, (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/api/v1/session")
      return route.fulfill({ json: signedIn });
    if (pathname === "/api/v1/auth/attempts") {
      return route.fulfill({
        json: attempt(`renew-${++starts}`, "pending", { qrUrl }),
      });
    }
    if (route.request().method() === "DELETE")
      return route.fulfill({ status: 204 });
    return route.fulfill({
      status: 404,
      json: {
        code: "RESOURCE_NOT_FOUND",
        message: "登录尝试不存在，请重新开始",
        requestId: "qr-fixture",
      },
    });
  });

  await page.goto("/profile#music-accounts");
  const dialog = page.locator("main");
  await dialog.getByRole("button", { name: "绑定网易云", exact: true }).click();
  await dialog.getByRole("button", { name: "扫码授权", exact: true }).click();
  await dialog.getByRole("button", { name: "生成二维码" }).click();
  await expect(dialog.getByText("登录尝试不存在，请重新开始")).toBeVisible();
  expect(starts).toBe(2);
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
    if (pathname === "/api/v1/session")
      return route.fulfill({ json: signedIn });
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

  await page.goto("/profile#music-accounts");
  await page.getByRole("button", { name: "绑定网易云", exact: true }).click();
  await page.getByRole("button", { name: "扫码授权", exact: true }).click();
  await page.getByRole("button", { name: "生成二维码" }).click();
  await expect.poll(() => pollStarted).toBe(true);
  const abortedPoll = page.waitForEvent("requestfailed", {
    predicate: (request) => request.url().endsWith("/old-qr/poll"),
  });
  try {
    await page.getByRole("button", { name: "短信授权", exact: true }).click();
    await expect.poll(() => canceled).toBe(true);
  } finally {
    releasePoll();
  }
  expect((await abortedPoll).failure()?.errorText).toContain("ABORTED");
  await expect(
    page.getByRole("heading", { name: "账号与音乐平台" }),
  ).toBeVisible();
  await expect(page.getByText("未绑定", { exact: true })).toHaveCount(2);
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
        const challenge = document.createElement("button");
        const first = ++opens === 1;
        challenge.textContent = first ? "取消测试滑块" : "完成测试滑块";
        challenge.style.cssText =
          "position:fixed;top:40%;left:40%;z-index:99999";
        challenge.onclick = () => {
          challenge.remove();
          this.callback(
            first
              ? { ret: 2 }
              : {
                  ret: 0,
                  ticket: "fixture-ticket",
                  randstr: "fixture-rand",
                },
          );
        };
        document.body.append(challenge);
        challenge.focus();
      }
    };
  });
  await page.route(accountRoutes, async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/api/v1/session")
      return route.fulfill({ json: signedIn });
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

  await page.goto("/profile#music-accounts");
  await page.getByRole("button", { name: "绑定酷狗", exact: true }).click();
  await page.getByPlaceholder("请输入绑定手机号").fill("13800138000");
  await page.getByRole("button", { name: "获取验证码" }).click();
  await expect(page.getByText("等待安全验证")).toBeVisible();
  await page.getByRole("button", { name: "打开滑块" }).click();
  const cancelChallenge = page.getByRole("button", { name: "取消测试滑块" });
  await expect(cancelChallenge).toBeFocused();
  await cancelChallenge.click();
  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: "已关闭腾讯滑块，请重新打开验证。" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "打开滑块" }).click();
  await page.getByRole("button", { name: "完成测试滑块" }).click();
  await expect(page.getByText("验证码已发送，请查看手机短信。")).toBeVisible();
  await page.getByPlaceholder("请输入短信验证码").fill("123456");
  await page.getByRole("button", { name: "授权酷狗" }).click();
  await expect(
    page.getByRole("heading", { name: "酷狗 · 测试酷狗" }),
  ).toBeVisible();
});

test("Kugou SMS can proceed without a platform challenge", async ({ page }) => {
  const calls: string[] = [];
  await page.route(accountRoutes, async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/api/v1/session")
      return route.fulfill({ json: signedIn });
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

  await page.goto("/profile#music-accounts");
  await page.getByRole("button", { name: "绑定酷狗", exact: true }).click();
  await page.getByPlaceholder("请输入绑定手机号").fill("13800138000");
  await page.getByRole("button", { name: "获取验证码" }).click();
  await expect(page.getByText("验证码已发送，请查看手机短信。")).toBeVisible();
  await expect(page.getByRole("button", { name: "打开滑块" })).toHaveCount(0);
  await page.getByPlaceholder("请输入短信验证码").fill("123456");
  await page.getByRole("button", { name: "授权酷狗" }).click();
  await expect(
    page.getByRole("heading", { name: "酷狗 · 测试酷狗" }),
  ).toBeVisible();
  expect(calls).toEqual([
    "/api/v1/auth/attempts",
    "/api/v1/auth/attempts/direct-sms/verify",
  ]);
});

test("Netease SMS retries a bad code and retains other saved accounts after unlinking", async ({
  page,
}) => {
  await page.setViewportSize({ width: 760, height: 760 });
  let session = { ...signedIn, accounts: [qq], revision: 1 };
  let unlinkAttempts = 0;
  await page.route(accountRoutes, async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/api/v1/session") {
      return route.fulfill({ json: session });
    }
    if (pathname.endsWith("/accounts/11")) {
      expect(route.request().headers()["x-account-id"]).toBe("1");
      expect(route.request().headers()["x-session-revision"]).toBe("1");
      expect(route.request().headers()["x-binding-revision"]).toBe("1");
      if (++unlinkAttempts === 1) {
        return route.fulfill({
          status: 503,
          json: {
            code: "SERVICE_UNAVAILABLE",
            message: "解绑失败，请重试。",
            requestId: "unlink-fixture",
          },
        });
      }
      session = { ...session, bindingRevision: 2, accounts: [qq] };
      return route.fulfill({ json: session });
    }
    const payload = route.request().postDataJSON();
    if (pathname.endsWith("/verify")) {
      if (payload.code !== "123456") {
        return route.fulfill({
          status: 400,
          json: {
            code: "INVALID_CODE",
            message: "网易云验证码错误或已过期，请重新获取验证码。",
            requestId: "fixture",
            platform: {
              operation: "netease-sms-captcha-verify",
              sdkStatus: 503,
              upstreamCode: 503,
              upstreamMessage: "验证码错误",
            },
          },
        });
      }
      session = { ...session, bindingRevision: 1, accounts: [netease, qq] };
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

  await page.goto("/profile#music-accounts");
  await page.getByRole("button", { name: "绑定网易云", exact: true }).click();
  await page.getByPlaceholder("请输入绑定手机号").fill("13800138000");
  await page.getByRole("button", { name: "获取验证码" }).click();
  await expect(page.getByText("网易云验证码已发送。")).toBeVisible();
  const code = page.getByPlaceholder("请输入短信验证码");
  const submit = page.getByRole("button", { name: "授权网易云" });
  const diagnostic = page.waitForEvent(
    "console",
    (message) =>
      message.text().startsWith("[LunarChant API] ") &&
      message.text().includes("INVALID_CODE"),
  );
  await code.fill("123400");
  await submit.click();
  await expect(
    page.getByRole("alert").filter({ hasText: "网易云验证码错误或已过期" }),
  ).toBeVisible();
  expect(
    JSON.parse((await diagnostic).text().slice("[LunarChant API] ".length)),
  ).toEqual({
    method: "POST",
    path: "/api/v1/auth/attempts/netease-sms/verify",
    status: 400,
    code: "INVALID_CODE",
    message: "网易云验证码错误或已过期，请重新获取验证码。",
    requestId: "fixture",
    platform: {
      operation: "netease-sms-captcha-verify",
      sdkStatus: 503,
      upstreamCode: 503,
      upstreamMessage: "验证码错误",
    },
  });
  await code.fill("123456");
  await submit.click();
  await expect(
    page.getByRole("heading", { name: "网易云 · 测试网易云" }),
  ).toBeVisible();
  await page
    .getByRole("article", { name: "网易云 · 测试网易云" })
    .getByRole("button", { name: "解绑" })
    .click();
  await expect(
    page.getByRole("heading", { name: "账号与音乐平台" }),
  ).toBeVisible();
  const confirm = page.getByRole("dialog", { name: "解绑音乐账号" });
  await expect(confirm).toContainText("已导入的歌单");
  await page.keyboard.press("Escape");
  const unlink = page
    .getByRole("article", { name: "网易云 · 测试网易云" })
    .getByRole("button", { name: "解绑" });
  await expect(unlink).toBeFocused();
  await unlink.click();
  await confirm.getByRole("button", { name: "确认解绑" }).click();
  await expect(
    page.getByRole("region", { name: "操作提示" }).getByRole("alert"),
  ).toHaveText("解绑失败，请重试。（请求编号 unlink-fixture）");
  await unlink.click();
  await confirm.getByRole("button", { name: "确认解绑" }).click();
  await expect(
    page.getByRole("button", { name: "绑定网易云", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "设为当前" })).toHaveCount(0);
  await expect(
    page.getByRole("article", { name: "QQ 音乐 · 测试QQ" }),
  ).toContainText("授权可用");
  await expect(
    page.getByRole("heading", { name: "账号与音乐平台" }),
  ).toBeInViewport();
  await expect(
    page.getByRole("heading", { name: "QQ 音乐 · 测试QQ" }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("region", { name: "账号与音乐平台" })
      .getByRole("button", { name: "QQ 音乐", exact: true }),
  ).toHaveCount(0);
});

test("reauthorization targets only the expired provider and keeps the site identity", async ({
  page,
}) => {
  let pair: SessionView = {
    ...signedIn,
    accounts: [
      { ...netease, vip: true },
      { ...kugou, authorizationStatus: "REAUTH_REQUIRED" },
    ],
    bindingRevision: 2,
  };
  await page.route(accountRoutes, async (route) => {
    const req = route.request();
    if (req.url().endsWith("/session")) return route.fulfill({ json: pair });
    if (req.method() === "DELETE") return route.fulfill({ status: 204 });
    if (req.url().endsWith("/verify")) {
      expect(req.postDataJSON()).toEqual({ code: "123456" });
      pair = {
        ...pair,
        bindingRevision: 3,
        accounts: [pair.accounts[0], { ...kugou, credentialVersion: "2" }],
      };
      return route.fulfill({
        json: attempt("renew", "confirmed", { session: pair }),
      });
    }
    expect(req.headers()["x-account-id"]).toBe("1");
    expect(req.headers()["x-binding-revision"]).toBe("2");
    expect(req.postDataJSON()).toEqual({
      provider: "kugou",
      flow: "sms",
      phone: "13800138000",
      targetAccountId: kugou.id,
    });
    return route.fulfill({ json: attempt("renew", "sms_sent") });
  });
  await page.goto("/profile#music-accounts");
  await expect(page.getByRole("article", { name: /网易云/ })).toContainText(
    "黑胶VIP · 授权可用",
  );
  const expired = page.getByRole("article", { name: /酷狗/ });
  await expect(expired).toContainText("需要重新授权");
  await expect(
    page.getByRole("button", { name: "绑定酷狗", exact: true }),
  ).toHaveCount(0);
  await expired.getByRole("button", { name: "重新授权" }).click();
  await page.getByPlaceholder("请输入绑定手机号").fill("13800138000");
  await page.getByRole("button", { name: "获取验证码" }).click();
  await expect(page.getByText("验证码已发送，请查看手机短信。")).toBeVisible();
  await page.getByPlaceholder("请输入短信验证码").fill("123456");
  await page.getByRole("button", { name: "授权酷狗" }).click();
  await expect(
    page.getByRole("region", { name: "操作提示" }).getByRole("status"),
  ).toHaveText("酷狗重新授权成功。");
  await expect(expired).toContainText("授权可用");
  await expect(
    page.getByRole("link", { name: /打开个人主页 · moonlistener/ }),
  ).toBeVisible();
});
