# LunarChant Web 独立账号与音乐平台绑定实施方案

## 1. 改造目标

用户用LunarChant用户名和密码注册、登录，之后可在账号设置页绑定多个网易云和酷狗账号，同一平台也允许绑定多个。每个浏览器会话同时只启用一个音乐账号。绑定成功后，首页推荐、搜索、播放、歌词和远程歌单继续按当前启用的音乐账号工作。没有绑定时，用户仍可进入应用和账号设置，音乐功能区域提供绑定入口。

曲库、歌单快照、红心状态、听歌历史、播放队列和进度仍按平台账号分别保存。第一轮已按平台账号保存的资料、设置、界面状态及自定义素材也沿用同一归属。举个例子，用户在网易云账号甲听了一首歌，再切到酷狗账号乙，历史、队列和播放进度会变成乙的记录。切回甲会加载甲的记录。网易云和酷狗各自维护自己的远程歌单和红心。

本方案以Web仓库第一轮合并提交 `0b3088d` 为基线，原Electron行为可对照 `8094c00`。本次涉及 `web/` 的页面、同源接口和状态管理，`server/` 的Spring Boot会话及访问控制，以及SQL Server的Flyway增量迁移。既有平台适配器与播放、歌单、历史、素材接口继续工作，账号归属检查集中在现有公共入口。本文给出设计、实施顺序和验收条件，可作为单独一轮开发的输入。

## 2. 用户在界面上怎么操作

### 2.1 注册与登录

直接访问首页、收藏或个人页时，前端先读取 `GET /api/v1/session`。访客进入 `/login`，页面显示「用户名」「密码」「登录」和「注册」入口。`/register` 使用用户名、密码和确认密码。注册成功直接进入应用。通过登录门禁进入的用户，登录后回到原来的站内路径；手动打开登录页时，默认进入首页。回跳地址只接受本应用的站内路径，排除登录、注册、协议相对地址和外站地址。

请求会话期间显示页面加载状态。账号服务故障时，显示「登录状态加载失败」和「重试」。已登录且未绑定的用户在首页可以看到应用布局，推荐区显示「绑定音乐账号」入口，而搜索、播放、收藏等依赖平台的数据区域显示相应空状态。顶部账号入口显示LunarChant用户名，并可打开账号设置。已有平台头像和会员标记仍根据当前启用的音乐账号展示。

### 2.2 绑定与使用账号

在设置页增加「账号与音乐平台」入口，跳转到 `/settings/accounts`。页面顶部显示当前LunarChant用户名和「退出LunarChant」。下方展示已绑定的音乐账号，包括平台、昵称或平台用户ID、当前启用状态和授权状态。每行根据状态提供「设为当前」「重新授权」和「解绑」。卡片和按钮沿用现有主题及间距，平台授权继续使用原来的扫码、短信和酷狗安全验证界面。

| 动作 | 完成后界面和数据 |
| --- | --- |
| 当前浏览器未选择音乐账号时绑定成功 | 自动启用刚绑定的账号，加载它的历史、队列及其他数据 |
| 已经启用一个账号，再绑定另一个 | 新账号加入列表，当前浏览器继续使用正在启用的账号 |
| 点击「设为当前」 | 保存旧账号进度，切换到目标账号，加载目标快照。用户再次点击播放后从已保存位置继续 |
| 同一个LunarChant用户在新浏览器登录 | 自动看到绑定列表，按最近成功启用的顺序选取授权可用的账号。原来的浏览器继续使用各自选中的账号 |
| 当前账号授权失效 | 当前账号保留在列表，显示「需要重新授权」。可读该账号的本站历史和快照，暂停依赖平台授权的搜索、音频和远程写入 |
| 解绑当前账号 | 移除平台授权，该账号从绑定列表消失。此前正在用它的会话回到已登录但未选中音乐账号的状态，可手动选择其他账号 |
| 解绑另一个账号 | 当前账号继续使用。其他浏览器如果正用已解绑账号，会在刷新会话时回到未选中状态 |
| 退出LunarChant | 结束当前浏览器会话，清理播放器和用户数据缓存，返回登录页。再次登录可恢复绑定列表 |
| 重新绑定自己解绑的账号 | 重新完成平台授权，恢复该账号原来的记录 |
| 绑定已归属其他LunarChant用户的平台账号 | 给出「该音乐账号已归属其他LunarChant账号」，现有账号和数据保持原归属 |

「重新授权」应针对列表里的具体账号。若用户扫码或输入短信验证码后，平台返回的是另一个用户ID，本次动作失败并提示重新选择账号。用户要另绑一个账号时，走「绑定网易云」或「绑定酷狗」。

当前上限沿用第一轮的8个账号。达到上限时提示先手动解绑一个；更新已有账号授权仍可执行。QQ沿用现有兼容代码及内部验收夹具，普通用户入口提供网易云和酷狗。

## 3. 数据模型与访问边界

### 3.1 三种ID

| ID | 表和作用 |
| --- | --- |
| 本站用户ID | 新增 `site_user.id`。识别LunarChant用户，关联本人的音乐账号和所有浏览器会话 |
| 音乐账号ID | 现有 `music_account.id`。由 `(provider, provider_user_id)` 唯一定位，原有业务表继续引用它 |
| 浏览器会话ID | 现有 `web_session.id`。会话关联本站用户，每个会话记录自己的 `active_account_id` 和修订号 |

### 3.2 Flyway V6

新增 `server/src/main/resources/db/migration/V6__site_users_and_platform_bindings.sql`，从已经应用V1至V5的数据库升级。按以下模型命名及建立约束，业务表中的 `account_id` 保留原值。

| 对象 | 字段和约束 |
| --- | --- |
| `site_user` | `id bigint IDENTITY`、`username varchar(32)`、`username_key varchar(32)`、`password_hash varchar(512)`、`binding_revision bigint NOT NULL DEFAULT 0`、创建时间。对 `username_key` 建立唯一索引，采用二进制排序规则，键由服务端按小写规范化 |
| `web_session` | 增加 `site_user_id bigint`，引用 `site_user.id`。迁移后新建会话必填，历史行可空且已撤销。增加按本站用户和当前音乐账号查找会话的索引。保留原到期时间、令牌摘要、撤销时间和修订号 |
| `platform_binding` | `account_id bigint` 为主键并引用 `music_account.id`，`site_user_id bigint NOT NULL` 引用 `site_user.id`。保存授权状态、加密凭据、密钥版本、凭据版本、绑定时间、更新时间和最近成功启用时间。索引覆盖按用户列出及按最近启用排序 |
| `platform_binding_confirmation` | `attempt_id uniqueidentifier` 为主键，保存本站用户ID、会话ID、音乐账号ID、确认后的会话及绑定列表修订号、凭据版本与过期时间。确认记录用于同一次请求重试 |
| `session_revision_seq` | SQL Server序列。新会话和会话变化时分配正修订号，使用JavaScript安全整数范围。修订号只用于判断同一状态及先后，允许跳号。第一轮会话同时撤销，新序列可从1起步 |

`platform_binding` 有三种状态。`AUTHORIZED` 持有可使用的加密凭据。`REAUTH_REQUIRED` 保留账号及归属，需要重新授权后才能继续调用平台。`UNBOUND` 保留归属行，凭据清空且不出现在绑定列表。通过数据库约束保证只有 `AUTHORIZED` 可以持有凭据和密钥版本。凭据版本每次写入、失效或清除都增加，解绑后仍保留版本。8个名额计算 `AUTHORIZED` 和 `REAUTH_REQUIRED` 的总数。新浏览器从 `AUTHORIZED` 中按最近启用时间倒序取第一个，相同时间以 `account_id` 稳定排序。记录为 `AUTHORIZED` 的意思是本系统尚未收到明确的失效结果，平台仍可能在下一次调用时拒绝授权。

### 3.3 第一轮数据如何恢复

V6撤销旧 `web_session`，清除 `session_account` 中属于旧会话的凭据。旧认证表结构保留，应用切换到新绑定路径。独立账号的所有请求都要通过新会话检查，旧Cookie访问受保护接口时按会话失效处理。

用户先注册本站账号，再按原方式扫码或短信授权。Spring Boot使用平台返回的 `provider` 和 `providerUserId` 查询 `music_account`，命中原行就复用原ID，查不到才生成新ID。旧历史、设置和播放状态已经引用该ID，所以第一次授权后可以直接加载；部署时无需按昵称、手机号或快照逐行迁移。归属以首次成功完成平台授权的LunarChant账号确定。绑定表已有同一ID且归属另一个用户时拒绝，即使该行是 `UNBOUND`。旧桌面版存在本地 `userData` 的数据沿用其本机存储，本文的接续流程针对第一轮Web库的数据。

### 3.4 站内权限与平台凭据

Spring Boot负责站内身份校验、绑定归属和凭据读写，Next.js负责浏览器会话Cookie、同源路由及平台请求。请求提供的 `X-Account-Id` 和 `X-Session-Revision` 用于确认页面使用的会话状态，服务器从 `lunarchant_session` 对应的记录确定本站用户。凡读取或修改平台账号数据，`AccountSessionGuard` 都检查会话有效、请求修订号匹配、当前账号归属于该本站用户且未解绑。本站历史和快照可在平台授权失效后读取；调用音乐平台还需要 `AUTHORIZED`。

平台凭据移动到 `platform_binding`，由现有 `CredentialCipher` 封装加解密。新增明确区分于旧会话凭据的绑定用途，并将本站用户ID、音乐账号ID和密钥版本作为关联数据。继续从服务环境加载 `APP_CREDENTIAL_KEY` 和 `APP_CREDENTIAL_KEY_VERSION`，持有同一库的后端实例使用同一套受控配置。站内密码交给Spring Security的 `PasswordEncoder`，和平台凭据用不同的存储字段。浏览器只接收账号摘要和会话视图。密码、平台Cookie、验证码和明文会话令牌均不写入日志。

Next.js继续对写请求执行来源检查，使用 `HttpOnly`、`SameSite=Lax` 的会话Cookie，部署于HTTPS时使用 `Secure`。Java内部接口继续只对回环上的Next.js服务开放并校验内部令牌。音频票据继续校验站内会话令牌、音乐账号及修订号；图片等无法随请求附自定义头的资源仍须由服务端查询当前会话并确认资源归属。

## 4. 接口契约

在 `web/src/shared/contracts/index.ts` 和Java的 `SessionView`、`AccountSummary` 中同步调整契约。公共接口 `GET /api/v1/session` 对访客返回 `{"user":null,"activeAccount":null,"accounts":[],"revision":0,"bindingRevision":0}`。已登录用户的示例如下。

```json
{
  "user": { "id": "42", "username": "moonlistener" },
  "activeAccount": null,
  "accounts": [],
  "revision": 103,
  "bindingRevision": 0
}
```

音乐账号摘要沿用 `id`、`provider`、`providerUserId`、`nickname`、`avatarUrl` 和 `vip`，增加 `authorizationStatus`（`AUTHORIZED` 或 `REAUTH_REQUIRED`）。绑定列表只含本用户的未解绑账号。本站用户ID和音乐账号ID沿用JSON字符串。登录门禁看 `user`，平台功能从 `activeAccount` 取账号，端侧数据请求继续发送现有两项会话头。在没有活动账号时，仅发送 `X-Session-Revision`。

| 对外路径，统一前缀 `/api/v1` | 请求与成功结果 |
| --- | --- |
| `POST /auth/register` | `{username,password}`，返回 `201 SessionView` 并设置新会话Cookie |
| `POST /auth/login` | `{username,password}`，返回 `200 SessionView` 并设置新会话Cookie |
| `GET /session` | 返回 `200 SessionView`，支持未登录、未绑定和已启用三种状态 |
| `DELETE /session` | 撤销当前浏览器的本站会话，返回 `204`，清除Cookie；重复退出及过期会话退出也能清除浏览器Cookie |
| `POST /auth/attempts` | 已登录用户发起平台绑定，沿用 `{provider,flow,phone?}`，重新授权时加 `targetAccountId`。返回 `201 AuthAttempt` |
| `POST /auth/attempts/{id}/{action}` | `action`取`poll`、`verify`或`challenge`。沿用原扫码、短信及滑块协议，最终 `confirmed` 返回当前 `SessionView` |
| `DELETE /auth/attempts/{id}` | 取消本浏览器当前尝试，返回 `204` |
| `PUT /session/active-account` | 发送 `{accountId}`；切换当前会话，返回 `200 SessionView` |
| `DELETE /session/accounts/{id}` | 解绑当前本站用户下的音乐账号，返回 `200 SessionView` |

在Java内增加 `POST /internal/v1/auth/register` 和 `POST /internal/v1/auth/login`。由Next.js生成新的高随机度会话令牌，通过内网请求头交给Java，Java保存摘要，提交后由Next.js设置Cookie。继续使用内部 `GET /internal/v1/session` 和会话管理路径。`POST /internal/v1/session/confirm` 改为平台绑定确认，必须有有效站内会话。请求保留现有的 `attemptId` 与平台确认字段，增加 `targetAccountId`（仅重新授权时）、`expectedBindingRevision` 和 `attemptExpiresAt`。初始会话修订号继续用 `X-Session-Revision` 传递。`getActiveCredential` 对应的内部接口增加 `credentialVersion`，供Next.js报告授权失效时使用。新增内部 `POST /internal/v1/session/active-credential/expire`，以当前账号、会话修订号及凭据版本为条件，只使实际被拒绝的那一版凭据失效。

错误沿用 `{code,message,requestId}`。前端按 `code` 分流，服务端继续提供诊断用 `requestId`。

| HTTP与错误码 | 界面或调用方如何处理 |
| --- | --- |
| `400 INVALID_REQUEST` | 显示输入校验提示，保留用户名并让用户修改 |
| `401 INVALID_CREDENTIALS` | 提示「用户名或密码错误」，未知用户和密码错误使用同一结果 |
| `401 SESSION_EXPIRED` | 清理当前用户数据并进入站内登录 |
| `403 ACCOUNT_ACCESS_DENIED` | 禁止访问其他用户绑定、资源或确认结果 |
| `409 USERNAME_TAKEN` | 注册页提示用户名已使用 |
| `409 ACCOUNT_CHANGED` | 中断旧请求，重新获取权威会话状态，不重放旧账号业务写入 |
| `409 PLATFORM_ACCOUNT_REQUIRED` | 本站会话有效，界面引导绑定或选择音乐账号 |
| `409 PLATFORM_ACCOUNT_OWNED` | 提示平台账号已有本站归属，不返回其他用户信息 |
| `409 PLATFORM_ACCOUNT_MISMATCH` | 重新授权返回的账号和选中的账号不同，提示重新发起 |
| `409 PLATFORM_ACCOUNT_LIMIT` | 提示已达到8个账号上限 |
| `409 PLATFORM_REAUTH_REQUIRED` | 保持本站登录并引导重新授权 |
| `429 REQUEST_LIMITED` | 返回 `Retry-After`，用于注册、登录和平台短信节流提示 |
| `502 UPSTREAM_UNAVAILABLE`／`503 SERVICE_UNAVAILABLE` | 分别提示音乐平台或本站服务暂不可用，保留重试入口 |

有效本站会话再次调用注册或登录提交口时，返回 `409 ALREADY_SIGNED_IN`。登录页如果检测到有效会话，直接进入目标页面。Next.js对站内写接口继续复用 `accountResponse`，成功与错误均走私有、禁止缓存的响应。

## 5. 按顺序实施

### 第一步　建表并验证旧数据接续

1. 在隔离SQL Server数据库应用V1至V5。通过测试写入一个网易云账号，包含播放事件、歌单快照、非零播放进度和素材，记录 `music_account.id`。现有原生集成用例见 `server/src/test/java/app/lunarchant/server/SqlServerAccountIT.java`。
2. 编写V6，建立第3节的表、索引及约束，撤销所有旧会话并清空其 `active_account_id`。`web_session.site_user_id` 为空的历史会话必须已撤销。核对原业务行继续引用原账号ID。
3. 执行 `flyway:migrate` 和 `flyway:validate`，分别验证从空库迁移和含数据的V5升级。同步更新原生测试里的迁移版本断言，改用本站账号建立测试会话。

### 第二步　完成本站注册、登录和退出

1. 在 `server/src/main/java/app/lunarchant/server/account/` 增加本站用户存储、认证服务及内部控制器。用户名接受4至32个英文字母、数字或下划线，首字符为字母或数字。显示保留大小写，匹配键用 `Locale.ROOT` 统一为小写，唯一约束处理并发注册。密码接受10至128个Unicode码点，按原值校验，包括空格。确认密码只在表单中复核；Java负责校验实际入参。账号找回留待后续。
2. 使用Spring Security的 `Argon2PasswordEncoder` 及所需运行时依赖，采用Argon2id、16字节盐、32字节哈希、并行度1、19 MiB内存、2次迭代。占位哈希预先用同一参数生成，用户不存在时也执行一次验证。对登录按规范化用户名、可信来源及服务总量限流，对注册按可信来源及服务总量限流。仅在IIS覆盖客户端转发头并已核对配置时使用转发地址，否则使用用户名及服务总量限制。限制状态定期清理，并在执行密码哈希前限制并发。
3. 在同一事务内完成用户注册及首个会话写入。再次登录创建独立会话，采用最近启用的可用绑定，期限沿用 `APP_SESSION_TTL`。注销只撤销当前会话，保留用户级绑定。已过期或不存在的会话根据接口返回访客视图或 `SESSION_EXPIRED`。
4. 在 `web/src/server/account/` 增加站内注册和登录处理，复用 `client.ts` 和 `http.ts`。在 `web/src/app/api/v1/auth/` 增加两个同源路由。让登录、注册和退出进入现有的浏览器会话操作队列，提交时检查权威会话。只有Java提交成功后才发出新Cookie。更新 `session.ts`，退出时清除过期Cookie。用HTTP验证注册返回的 `user` 非空、活动账号为空，以及重复注册、正确和错误密码、刷新及退出。

### 第三步　将平台登录改为绑定授权

1. 修改 `web/src/server/account/auth-handlers.ts` 和 `prelogin.ts`。先确认本站会话有效；重新授权还要校验 `targetAccountId` 属于该用户、尚未解绑且平台一致。校验通过才调用出码或发短信。尝试状态仍保存在Next.js进程内，同时绑定浏览器标识、本站用户、会话令牌、发起时的会话修订号和绑定列表修订号。新尝试取消旧尝试。轮询、验证码和确认前核对这些条件；服务重启后提示重新发起。
2. 保留 `web/src/server/platform/auth.ts` 内的扫码、短信和滑块流程。平台确认后，Next.js用现有站内会话把实名结果和私有凭据发给内部确认接口。Java在同一事务校验初始会话状态、查找音乐账号、认领归属、写入凭据、按第2节选中账号，并记录确认结果。在已达到8个账号时，拒绝新绑定，仍允许更新已有授权。重新授权时平台身份必须与选中目标一致。
3. 从 `finishAttempt` 移除创建站内会话和写站内Cookie的职责。重试同一 `attemptId` 时，先确认会话仍有效且用户和会话与收据一致，再核对收据记下的确认后状态。确认后的会话修订号、绑定列表修订号或实际绑定状态已变化时返回 `ACCOUNT_CHANGED`。首次确认走初始状态校验，已确认的重试走确认后状态校验。确认记录在尝试过期或站内会话过期时失效，以较早者为准。若浏览器在提交后丢失响应，先从 `GET /session` 查绑定是否已成功。
4. 用接口测试验证访客不能出码、两个用户并发认领只有一个成功、重复确认只提交一次、站内退出后扫码确认不能保存，以及重新授权时扫码用了另一个账号能收到明确提示。

### 第四步　收口切换、解绑和授权失效

1. 改造 `AccountSessionService.java`、`SessionRepository.java` 和 `AccountSessionGuard.java`。会话或绑定事务先锁本站用户，再锁涉及的会话，最后读写音乐账号及绑定。已有平台数据写入若从会话行开始锁定，则继续向账号数据行获取锁，禁止在持有账号锁时回头等待本站用户或会话。用SQL Server的唯一约束和有限事务重试处理跨用户同时认领，失败时回滚会话、凭据和归属的全部写入。
2. 切换只改变发起会话的当前账号和修订号，并记录目标账号的最近启用时间。当前已经是目标账号时直接返回。已知授权失效的非当前账号须先重新授权。解绑时标记 `UNBOUND`、清空凭据、移除所有有效会话中对该账号的当前选择，并为被修改的会话重新分配修订号。其他会话保留自己的当前账号。
3. 每次绑定、重新授权、解绑或确认授权失效都增加本站用户的绑定列表修订号。读取 `SessionView` 时同时核对会话修订号、绑定列表修订号，变化时限次重读。仅列表变化时，保留当前播放器。仅当正在启用的授权被更新或失效时，更新对应会话的修订号。新登录按最近启用选择，管理列表按平台、账号ID稳定排序。
4. 平台明确拒绝账号凭据时，Next.js携带取得该凭据时的版本向Java报告。Java通过绑定状态和凭据版本条件更新，过时报告不得覆盖较新的授权。平台限流、会员限制、单首下架、音源过期和网络错误继续走原错误路径。解绑前已发送给第三方的请求可能已经生效，以平台实际读回为准，不自动重试到另一个账号。
5. 保留业务接口的 `AccountContext`、曲目标识及媒体范围请求。复核 `web/src/server/music/http.ts`、`playlist-handlers.ts`、`account-data.ts` 和媒体路由，确保使用旧账号ID、资源ID、旧会话修订号或媒体票据时，无法访问已解绑账号。新发起的音频范围请求应重新校验会话，而浏览器已缓冲的音频在前端收到变更时停止播放。

### 第五步　替换登录入口并联调界面

1. 把 `web/src/app/(browse)/login/page.tsx` 换成站内登录，新增注册页及 `/settings/accounts`。原 `LoginPage.tsx` 的平台面板、扫码和短信Hooks移到账号设置。将平台「登录成功」「退出登录」等提示改成「绑定成功」「重新授权」「解绑」，更新 `AppLayout.tsx` 和 `ProfilePage.tsx` 指向旧登录页的管理入口。
2. 修改 `AuthDialogGate.tsx` 和 `AppRuntime.tsx` 的启动流程。用 `user` 判断站内登录，用 `activeAccount` 判断音乐功能。逐页检查 `AppSearchBar.tsx`、`RecommendPage.tsx`、`FavoritesPage.tsx`、`LocalMusicPage.tsx`、`ProfilePage.tsx` 和 `SettingsPage.tsx`。未选择音乐账号时禁止发起平台级请求，并显示对应的关联入口。账号设置仍可操作。
3. 在 `useAccountState.ts` 中先提交本站会话状态，再读取活动账号数据。会话读取失败显示登录状态重试；音乐数据读取失败保留本站身份和设置入口，可重试该批读取；平台授权失效保留本站历史和快照，并提供重新授权。未选择账号时清空仍留在内存中的旧业务数据。请求作用域由 `user.id`、`activeAccount.id` 和会话修订号共同确定。标签页回到前台或收到 `ACCOUNT_CHANGED` 时重新读取会话，迟到的旧作用域响应丢弃。
4. 保留 `PlayerAccountRuntime.tsx` 的快照加载入口。切换、解绑当前账号或退出前先暂停，等旧账号的进度提交结束，再取消旧请求、清理旧音源和页面缓存。`playbackPersistence.ts` 的常规异步写入目前会吞掉失败；给有等待要求的提交入口返回可识别的结果，失败时提示，禁止用新账号头重发旧进度。仅新增非当前绑定或解绑其他账号时，播放器保持当前曲目和进度。因其他浏览器解绑而失去访问权限时直接清理本机播放器。
5. 用两个浏览器调用真实Web前后端，给两个音乐账号分别写入可区分的历史和进度，核对首次使用、新浏览器自动恢复、当前选择互不影响、应用退出及解绑。

### 第六步　测试并部署

先在隔离SQL Server上运行实现分支的V5升级和V6空库流程，再启动Spring Boot和Next.js。代码实现完成后，在仓库根目录用Git Bash执行 `./init.sh`，在 `web/` 运行 `pnpm typecheck`、`pnpm format:check`、`pnpm test:unit` 和 `pnpm test:browser`，在 `server/` 对迁移后的隔离库运行 `.\mvnw.cmd -Psql-integration verify`。用 `web/tests/a/account-http.test.ts`、`account-state.test.ts`、`account-login.spec.ts` 和 `server/src/test/java/app/lunarchant/server/account/AccountSessionTests.java` 的现有结构扩展用例。

| 验收事项 | 操作和应看到的结果 |
| --- | --- |
| 站内身份 | 注册直接登录；刷新仍为同一用户；重复用户名大小写不区分；错误密码和未知用户提示一致；退出后再次进入需要登录 |
| 未绑定 | 能进首页和账号设置，页面不给音乐平台发请求 |
| 首次绑定与切换 | 网易云首次绑定后启用；添加另一个网易云和一个酷狗；分别写入播放进度后轮流切换，恢复各自的进度、历史和队列 |
| 平台数据 | 当前平台决定搜索、歌词、音源和远程歌单；切换后旧音源票据失效；远程歌单写入从原平台读回 |
| 多浏览器 | 第二个浏览器自动恢复最近启用的可用账号，改变第二个浏览器的选择和退出均不影响第一个 |
| 解绑 | 解绑后所有选中该音乐账号的浏览器都失去其访问权限，站内登录仍有效。原用户重新授权可恢复记录，另一用户授权同一平台账号被拒 |
| 旧数据 | V5会话失效；授权同一平台ID后原历史、进度、歌单快照和素材可读，SQL中原 `music_account.id` 不变 |
| 竞态 | 重复确认只写一份；跨用户认领只有一个成功；退出或跨浏览器解绑后旧确认不能改变绑定；旧凭据失效报告不会覆盖新授权 |
| 真实授权 | 网易云扫码和短信、酷狗短信及触发时的安全验证须各记录结果。授权成功后验证刷新、推荐、搜索、播放、进度拖动及远程歌单 |

发布验收在目标Windows Server站点上使用获准的网易云和酷狗账号完成；生成二维码或收到短信只算完成授权第一步。正式切换前备份SQL Server，停掉旧版写入，应用并校验V6，再启动同一版本的Spring Boot和Next.js。回环健康返回 `UP` 后，经IIS公开地址测试站内注册、平台重新授权和旧数据恢复。部署记录写明应用及迁移版本、验收结果。需回退时，从切换前备份恢复到隔离实例验证，再安排数据库和应用一同回退；切换后新增数据先另行保全。
