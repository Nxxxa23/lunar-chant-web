# LunarChant Web

## 本地启动

登录联调依次启动SQL Server、Spring Boot和Next.js。先用用户名和密码注册或登录LunarChant，再从「设置 → 账号与音乐平台」绑定网易云或酷狗，同一平台可绑定多个账号。升级到`V6`后，第一轮的会话会失效。用原平台账号重新授权，即可接续该账号的历史、歌单和播放进度。

1. 准备开发用SQL Server数据库，执行Flyway迁移和校验。使用与数据库一致的认证方式配置Spring Boot，再启动后端。用`GET /internal/v1/health`确认返回`200`和`{"status":"UP"}`。[后端启动与数据库迁移](server/README.md)
2. 在`web/.env.development.local`设置以下变量。`APP_INTERNAL_TOKEN`填入运行Spring Boot时使用的同一个值。`APP_PUBLIC_ORIGIN`填写浏览器实际打开的协议、主机名和端口。

   ```dotenv
   APP_INTERNAL_BASE_URL=http://127.0.0.1:8080
   APP_INTERNAL_TOKEN=<与Spring Boot一致的令牌>
   APP_PUBLIC_ORIGIN=http://127.0.0.1:3000
   ```

3. 在仓库根目录执行下面的命令。前端使用`Node.js 24 LTS`和`web/package.json`指定的`pnpm`版本。端口被占用时，同时修改启动端口和`APP_PUBLIC_ORIGIN`。

   ```sh
   cd web
   pnpm install --frozen-lockfile
   pnpm dev --hostname 127.0.0.1 --port 3000
   ```

用浏览器打开 [http://127.0.0.1:3000](http://127.0.0.1:3000)。首页入口是`web/src/app/(browse)/page.tsx`，`@/*`指向`web/src/`。

网易云默认通过项目自带的适配器连接。若为搜索、推荐、歌词或音源配置`NETEASE_BASE_URL`，应填写可信的HTTPS网关。仅本机回环网关可使用HTTP。该网关会收到对应网易云账号的请求凭据。

同一部署的所有Next.js实例使用相同的`APP_INTERNAL_TOKEN`，音源票据可在实例之间使用。扫码、短信和安全验证进行期间，代理需把同一浏览器的授权请求转发到同一个Next.js实例。实例重启后，扫码页会自动生成一次新二维码，短信授权需要重新获取验证码。

## 构建

在`web/`中运行`pnpm lint`检查代码，运行`pnpm build`构建。构建后运行`pnpm start --hostname 127.0.0.1 --port 3000`启动生产服务。

## 并行开发契约

共同骨架为 `4966f4825c1785d0d0581d27c7ace3b83567b5b1`，原桌面源码基线为 `8094c00b59ae23b68379f71a21d9ae06e55da28d`。

B 提供 `@/shared/contracts`、`@/shared/api/browser`、`@/features/player/usePlayerActions` 及 `@/server/platform`。A 提供 `@/server/account/client`、`@/features/auth/useAccountState`、`@/features/auth/accountPreferenceActions` 及账号数据模块。接口样例位于 `web/tests/contracts/http.json`。账号数据使用会话修订号隔离，设置和播放状态使用版本化快照。

B 的测试入口、跨分支依赖和合并验收清单见 [B 分支验收](web/tests/b/README.md)。
