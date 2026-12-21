# A线账号与个人数据验收

在临时集成工作区合入A、B两边的代码，保留B的根布局和首页，再从`web/`运行下列命令。测试使用合成账号和素材，平台接口替身放在`tests/a/`，网页仍使用正式路由和播放器。

```powershell
pnpm install --frozen-lockfile
pnpm typecheck
pnpm exec prettier --check tests/a
pnpm test:unit
pnpm build
pnpm exec playwright install chromium
pnpm start --hostname 127.0.0.1 --port 3090
```

另开终端运行浏览器测试。已启动的测试服务使用`PLAYWRIGHT_BASE_URL`指定的地址。

```powershell
$env:PLAYWRIGHT_BASE_URL = 'http://127.0.0.1:3090'
pnpm test:browser tests/a --workers=2
```

单独跑A线单测可用`pnpm exec tsx --test tests/a/*.test.ts`。两侧真实服务的启动顺序见[后端运行说明](../../../server/README.md)；浏览器替身用例可以直接连接上述Next.js进程。

## 公开与内部接口对应

公开前缀为`/api/v1`，内部前缀为`/internal/v1`。下表核对V0.3表6-1、6-3与6-7。`public-routes.test.ts`加载25个实际A线路由模块并检查HTTP导出。后端`LunarchantServerApplicationTests`按实际Spring MVC映射核对内部方法。SDK调用使用B提供的`@/shared/api/browser`和`@/shared/contracts`，Node测试中只有服务端标记、回环客户端和第三方响应通过测试入口处理。

| 公开方法与路径                                                                                              | 对应内部方法与路径                                                                                                  | 验收用例                                                                                   |
| ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `GET /session`、`DELETE /session`                                                                           | 同名。访客读取可由Next.js直接返回                                                                                   | `account-http.test.ts`                                                                     |
| `PUT /session/active-account`、`DELETE /session/accounts/{id}`                                              | 同名，携带当前账号及修订号                                                                                          | `account-http.test.ts`、`account-login.spec.ts`                                            |
| `POST /auth/attempts`及`POST /auth/attempts/{id}/poll`、`/challenge`、`/verify`                             | Next.js调用B的`startAuth`、`pollAuth`、`submitChallenge`、`verifyAuth`。确认后调用`POST /session/confirm`           | `account-http.test.ts`、`account-login.spec.ts`                                            |
| `DELETE /auth/attempts/{id}`                                                                                | Next.js废弃预登录尝试                                                                                               | `account-http.test.ts`、`account-login.spec.ts`                                            |
| `GET /playlists`、`GET /playlists/{id}`                                                                     | 同名                                                                                                                | `library-http.test.ts`                                                                     |
| `POST /playlists/sync`、`POST /playlists`、`DELETE /playlists/{id}`、`PUT /playlists/{id}/tracks/{trackId}` | `GET /session/active-credential`后调用B平台适配，读回后`PUT /playlists/snapshot`。同步用`replaceAll`，其余用`merge` | `playlist-http.test.ts`、`favorites.spec.ts`                                               |
| `PUT /playlist-snapshots/{id}/tracks/{trackId}`                                                             | 同名，本次仅追加本站快照成员                                                                                        | `library-http.test.ts`、Java `LibraryTests`                                                |
| `GET /favorites`；`PUT /favorites/{trackId}`                                                                | 读同名接口。网易云与酷狗写平台后读回并保存快照，QQ直接写同名内部接口                                                | `library-http.test.ts`、`playlist-http.test.ts`                                            |
| `GET /history`、`GET /history/summary`、`PUT /history/events/{eventId}`                                     | 同名，播放用毫秒，统计使用浏览器IANA时区                                                                            | `history-http.test.ts`、`profile-music.spec.ts`                                            |
| `GET /me/library`、`PUT /me/library/tracks/{trackId}`                                                       | 同名                                                                                                                | `library-http.test.ts`                                                                     |
| `GET/PATCH /me/profile`                                                                                     | 同名                                                                                                                | `account-data-http.test.ts`、`profile-music.spec.ts`                                       |
| `GET/PUT /me/playback-state`、`/me/settings`、`/me/ui-state`                                                | 同名，各自维护版本                                                                                                  | `account-data-http.test.ts`、`account-preferences.test.ts`、`settings.spec.ts`             |
| `POST /me/assets/{kind}`、`GET /me/assets/{id}`                                                             | 同名。公开的`[segment]`按HTTP方法取种类或ID，下载走Cookie与素材归属                                                 | `account-data-http.test.ts`、Java `AccountDataTests`                                       |
| B侧`GET /app/version`                                                                                       | Next.js返回构建版本                                                                                                 | B侧版本用例                                                                                |
| 内部健康与凭据                                                                                              | `GET /health`供运维探测。`GET /session/active-credential`供Next.js平台适配使用                                      | Java `LunarchantServerApplicationTests`、`AccountSessionTests`；Web `account-http.test.ts` |

## 附录B验收记录

| 编号            | 可重放的合成用例                                                                                                                                                                           | 合并后实测                                                                                                      |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| B02/B03/B04     | `account-login.spec.ts`覆盖网易云扫码成功、过期与取消，短信错码后重试，酷狗直发与滑块取消后再确认，删除当前账号后切换剩余账号。固定短信验证码`123456`，错码`123400`                        | 用授权账号执行原版与Web流程，核对真实二维码、短信、滑块与账号切换                                               |
| B12/B13         | `favorites.spec.ts`与`playlist-http.test.ts`覆盖建单、部分失败补加、写后读回、重复成员、同步失败和QQ本站红心                                                                               | 用测试歌单复核真实增删、完整分页、酷狗`fileId`及平台红心                                                        |
| B14/B15         | `profile-music.spec.ts`覆盖近期排序、筛选、排行和统计、昵称及头像。Java `HistoryTests`覆盖重复事件和有效次数。合成图片为1像素PNG                                                           | 核对真实音源出声后的统计、两浏览器资料恢复、同素材热力图                                                        |
| B16/B18/B20     | `settings.spec.ts`覆盖新浏览器恢复和重置。`account-preferences.test.ts`验证版本冲突重放及滚动与推荐焦点互不覆盖。`favorites.spec.ts`验证列表和详情滚动；素材传输和归属由HTTP与Java用例覆盖 | 同视口核对背景、控件与窗口区域。复测刷新、浏览器前进后退和全屏焦点；发布侧核对IIS限额和回环健康                 |
| B21             | 受控会话的账号隔离及QQ只读歌单、本站收藏有合成用例                                                                                                                                         | 由部署侧提供授权QQ会话，复核推荐、搜索、播放、歌词与会话失效                                                    |
| B07/B08/B11/B17 | A侧`useAccountState`、`playerData`、播放快照、历史、曲库、本站快照加歌、偏好保存和素材路由齐全。B侧`usePlayerActions`、播放器运行时与面板用这些入口                                        | 使用真实可播放曲目复核跨页同一音频元素、进度恢复与Range拖动、多歌单追加、全量同步覆盖、独立播放背景及各播放控件 |

实际平台联测需要双方Web代码、已执行迁移的隔离数据库、回环Spring Boot和已授权平台账号。QA记录应附两侧SHA、视口、素材、触发步骤及观察结果。真实QQ会话由部署环境提供，发布时使用IIS公开入口核对Cookie、大小限制和实际媒体响应。
