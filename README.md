# LunarChant Web

## 本地启动

本地联调依次启动SQL Server、Spring Boot和Next.js。首次使用这版应用请新建独立的空数据库，从`V1`运行到`V12`。`V7`会拒绝带旧用户数据的数据库。不要在旧库上清表或重置迁移记录。日常启动沿用已初始化的新库。

注册本站账号后即可搜索、创建歌单和点红心。在「个人主页 → 账号与音乐平台」分别绑定网易云、酷狗，每个平台最多绑定一个账号。过期时使用原账号重新授权。换账号前先解绑，本站保存的资料、歌单、红心和听歌记录都会保留。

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

## 账号与音乐数据

浏览器通过`/api/v1`访问Next.js。请求中的`X-Account-Id`是本站用户ID，`X-Session-Revision`标识登录会话。Next.js通过`/internal/v1`访问Spring Boot，按曲目来源选择绑定，凭据只在服务端使用。共享类型见`web/src/shared/contracts`，示例见`web/tests/contracts/http.json`。

- 资料、主题、歌词样式、背景、歌单、喜欢、搜索历史与听歌记录随本站用户同步。设置保存时携带版本，发生冲突后重新读取并合并修改的字段。
- 「歌单 → 导入歌单」只读取平台数据。重试未完成项会复用请求ID，重新选择并发起导入则创建独立副本。本站编辑不会写回平台。
- 浏览器使用`IndexedDB`中的`LunarChant.device`保存队列、播放进度和页面位置。清除站点数据会清除本机记录。重新登录后，已有本站数据仍可从服务端加载。

[账号与个人数据测试](web/tests/a/README.md) · [搜索和播放器测试](web/tests/b/README.md)
