# B 分支验收

在 `web/` 运行 `pnpm test:unit` 执行 A/B 单测，`pnpm test:browser --list` 检查浏览器用例注册。A 的跨分支依赖合入后运行 `pnpm typecheck`、`pnpm lint`、`pnpm format:check` 和 `pnpm build`。单测直接覆盖会话修订号、曲目标识、分页、歌单成员、媒体票据、Range 和播放队列。

启动合并后的 Web 和 Spring Boot，再运行 `pnpm test:browser`。默认访问 `http://127.0.0.1:3000`。真实搜索需要设置 `PLAYWRIGHT_ACCOUNT_STATE` 为本地 Playwright 登录态文件路径，以及已知能返回歌曲的 `PLAYWRIGHT_SEARCH_QUERY`。登录态文件存放在仓库外。

| 验收项      | 合并后验证                                                                       |
| ----------- | -------------------------------------------------------------------------------- |
| B01/B18/B20 | 首页、直达和拦截播放页、前进后退，覆盖层关闭后恢复原页面及滚动位置               |
| B03/B04/B21 | 网易云扫码及短信、酷狗短信滑块、QQ 兼容会话。使用授权测试账号                    |
| B05/B06/B13 | 四组推荐、原焦点索引、搜索防抖、关闭与重开、红心读回及旧账号响应丢弃             |
| B07–B10     | 唱片入口、单音频节点、播放和拖动。核对 200/206/416、拖动到未缓冲位置、歌词和频谱 |
| B11–B14     | 有序歌单成员、两张歌单部分成功、收藏读回、首次播放历史及自然累计                 |
| B15–B17     | 刷新恢复但等主动播放、换账号停播、播放器设置、资源权限与背景恢复                 |
| B19         | 同版本重新部署，检查旧页面显示刷新提示，最小化后可重新展开                       |

跨分支引用包括 `server/account/client`、`features/auth/{useAccountState,AuthDialogGate,accountPreferenceActions}`、`features/{profile/profileStore,settings/settingsStore}`、`shared/lib/{pageScrollMemory,settingsState}`、A 的页面和账号数据路由。
