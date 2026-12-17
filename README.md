# LunarChant Web

## 本地启动

在仓库根目录执行以下命令。前端使用 Node.js 24 LTS 和 `web/package.json`指定的`pnpm`版本。

```sh
cd web
pnpm install --frozen-lockfile
pnpm dev
```

浏览器打开 [http://localhost:3000](http://localhost:3000)。首页入口是`web/src/app/(browse)/page.tsx`，`@/*`指向`web/src/`。

## 构建

在`web/`中运行`pnpm lint`检查代码，运行`pnpm build`构建。构建后运行`pnpm start --hostname 127.0.0.1 --port 3000`启动生产服务。

## 并行开发契约

共同骨架为 `4966f4825c1785d0d0581d27c7ace3b83567b5b1`，原桌面源码基线为 `8094c00b59ae23b68379f71a21d9ae06e55da28d`。

B 提供 `@/shared/contracts`、`@/shared/api/browser`、`@/features/player/usePlayerActions` 及 `@/server/platform`。A 提供 `@/server/account/client`、`@/features/auth/useAccountState`、`@/features/auth/accountPreferenceActions` 及账号数据模块。接口样例位于 `web/tests/contracts/http.json`。账号数据使用会话修订号隔离，设置和播放状态使用版本化快照。

B 的测试入口、跨分支依赖和合并验收清单见 [B 分支验收](web/tests/b/README.md)。
