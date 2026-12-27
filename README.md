# LunarChant Web

## 本地启动

本地联调依次启动SQL Server、Spring Boot和Next.js。首次使用这版应用请新建独立的空数据库，从`V1`运行到`V12`。`V7`会拒绝带旧用户数据的数据库。不要在旧库上清表或重置迁移记录。日常启动沿用已初始化的新库。

注册本站账号后即可搜索、创建歌单和点红心。在「个人主页 → 账号与音乐平台」分别绑定网易云、酷狗、QQ音乐，每个平台最多绑定一个账号。过期时使用原账号重新授权。换账号前先解绑，本站保存的资料、歌单、红心和听歌记录都会保留。

QQ音乐的公开搜索、收藏和加入本站歌单只需登录本站。点「绑定QQ 音乐」，选择「手机QQ扫码」或「微信扫码」，生成二维码后用对应应用扫码并确认。绑定后可查看每日推荐、猜你喜欢、新歌速递和飙升榜，导入歌单并按账号权益播放歌曲。喜欢和个人主页的听歌排行都可按QQ音乐筛选。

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

通过服务器IP或域名使用HTTP时，在Next.js运行环境显式设置`APP_PUBLIC_ORIGIN`，例如`http://192.0.2.10:3000`。协议、主机和端口须与浏览器地址一致，站点写请求会校验来源。未配置时只允许本机回环地址。HTTP会明文传输密码和会话Cookie，适合在可信内网使用。通过反向代理访问时，把所有页面和`/api/v1`转给Next.js，Spring Boot仍只监听`127.0.0.1:8080`。

网易云默认通过项目自带的适配器连接。若为搜索、推荐、歌词或音源配置`NETEASE_BASE_URL`，应填写可信的HTTPS网关。仅本机回环网关可使用HTTP。该网关会收到对应网易云账号的请求凭据。

同一部署的所有Next.js实例使用相同的`APP_INTERNAL_TOKEN`，音源票据可在实例之间使用。扫码、短信和安全验证进行期间，代理需把同一浏览器的授权请求转发到同一个Next.js实例。实例重启后，扫码页会自动生成一次新二维码，短信授权需要重新获取验证码。

已通过本站扫码绑定QQ音乐且授权有效时，服务端会使用该账号搜索歌曲。未绑定或授权已过期时，仍可公开搜索。如果QQ音乐过滤了首屏结果或搜索服务暂时不可用，本站会尝试显示QQ音乐返回的单曲联想结果。这种情况下能看到的歌曲较少。

QQ音乐搜索续页的游标短期保存在处理请求的Next.js实例中。多实例部署时，可复用会话亲和性让当前搜索继续在同一实例翻页。实例重启、游标到期或切换QQ音乐账号后，重新搜索即可继续。

### QQ音乐授权服务

默认由Next.js服务端通过第三方库[qqmusic-api-enhanced@1.0.11](https://www.npmjs.com/package/qqmusic-api-enhanced/v/1.0.11)（`MIT AND Apache-2.0`）请求QQ音乐，无需部署网关。扫码确认后，服务端核对QQ音乐身份并保存授权会话，供资料、会员、推荐、歌单、歌词与点播使用。浏览器只接收本站账号摘要和临时媒体票据。微信扫码状态使用长轮询，反向代理的请求超时应大于30秒。

「设置 → QQ音乐」按[QQ音乐会员特权表](https://y.qq.com/portal/vipportal/privileges.html)标注音质。豪华绿钻可选无损和`Hi-Res`，超级会员还可选臻品系列、杜比全景声和`DTS:X`。[无损音质说明](https://y.qq.com/portal/vipportal/privilege-detail.html?id=sq)也列出了音乐包。当前SDK无法单独识别音乐包，接入网关时可通过`qualities`明确授权相应档位。

每首歌实际能播放的音质由平台返回的音源和浏览器解码能力决定。自动模式优先尝试无损。全屏播放器显示本次播放的实际档位，单曲降档保留原偏好。`Hi-Res`需要平台提供匹配的文件大小、采样率和位深，无法确认时按实际返回的其他档位播放。试听片段单独标记，不计入完整播放记录。

#### 可选的外部网关

已有独立授权服务的部署可同时设置`QQ_MUSIC_GATEWAY_URL`和`QQ_MUSIC_GATEWAY_TOKEN`。远程地址使用HTTPS，本机回环允许HTTP。启用后，新扫码请求交给该服务。两种接入方式的会话彼此隔离，已有网关绑定仍需原服务，撤掉网关后可用原音乐账号重新授权。

下表是LunarChant与网关之间的接口。所有请求均为POST JSON，路径相对于配置的服务地址。网关在每次读曲库或取源时根据授权凭据核对平台权益。`credential`始终留在服务端。`providerUserId`取QQ音乐稳定身份，两种扫码如果返回同一音乐身份，本站可用原账号重新授权。

| 路径 | 请求字段 | 返回字段 |
| --- | --- | --- |
| `/auth/attempts` | `channel`为`qq`或`wechat` | `attemptId`、`qrUrl`（PNG、JPEG或WebP的Base64数据URL）、`expiresAt`（ISO时间）、可选`pollAfterMs` |
| `/auth/attempts/poll` | `attemptId`、原`channel` | `status`为`pending`、`scanned`、`confirmed`、`expired`或`failed`。确认时返回`confirmed`对象，含`providerUserId`、`nickname`、`avatarUrl`、`vip`、`credential` |
| `/auth/attempts/cancel` | `attemptId`、原`channel` | `204`或成功JSON |
| `/membership` | `credential`、`providerUserId` | `tier`为`none`、`qq-music`、`qq-green`、`qq-super`、`other`或`unknown`，可选毫秒时间戳`expiresAt`和可用档位数组`qualities` |
| `/tracks/source` | `credential`、原`trackKey`、可选`quality` | HTTPS`url`、必填布尔值`isPreview`、`durationMs`，可选`backupUrls`、ISO时间`expiresAt`、已确认的`quality`。试听返回片段时长 |
| `/tracks/lyrics` | `credential`、原`trackKey` | `LyricsResult`，时间单位为秒 |
| `/recommendations` | `credential` | `RecommendationResult`的四个分区。个别分区失败也返回相应分区对象及其错误 |
| `/playlists` | `credential` | `{ items: RemoteList[] }`，包含真实创建者与平台确认的收藏夹类型 |
| `/playlists/members` | `credential`、`playlistId`、`offset`、`limit` | `{ items: PlaylistMember[], total, hasMore, revision? }`。保持原始顺序及重复成员，分页期间总数与可选的`revision`保持一致 |

QQ音质标识见`web/src/shared/lib/playbackQuality.ts`。已授权且网关明确返回档位时，音质设置允许选择相应高级档。单曲不可用返回`SOURCE_NOT_FOUND`，指定档位不可用返回`QQ_QUALITY_UNAVAILABLE`。只有网关明确拒绝当前凭据时才以HTTP 403或409返回`PLATFORM_REAUTH_REQUIRED`。无法识别的返回档位留空。试听票据独立标记并由历史接口拒绝计入完整播放。

## 构建

在`web/`中运行`pnpm lint`检查代码，运行`pnpm build`构建。构建后运行`pnpm start --hostname 127.0.0.1 --port 3000`启动生产服务。

## 账号与音乐数据

浏览器通过`/api/v1`访问Next.js。请求中的`X-Account-Id`是本站用户ID，`X-Session-Revision`标识登录会话。Next.js通过`/internal/v1`访问Spring Boot，按曲目来源选择绑定，凭据只在服务端使用。共享类型见`web/src/shared/contracts`，示例见`web/tests/contracts/http.json`。

- 资料、主题、歌词样式、背景、歌单、喜欢、搜索历史与听歌记录随本站用户同步。设置保存时携带版本，发生冲突后重新读取并合并修改的字段。
- 「歌单 → 导入歌单」只读取平台数据。重试未完成项会复用请求ID，重新选择并发起导入则创建独立副本。本站编辑不会写回平台。
- 浏览器使用`IndexedDB`中的`LunarChant.device`保存队列、播放进度和页面位置。清除站点数据会清除本机记录。重新登录后，已有本站数据仍可从服务端加载。

[账号与个人数据测试](web/tests/a/README.md) · [搜索和播放器测试](web/tests/b/README.md)
