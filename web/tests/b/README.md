# 搜索和播放器验收

在`web/`中执行`pnpm test:unit`，再用`pnpm test:browser --list`核对浏览器用例。单元测试检查曲目标识、搜索游标、推荐缓存、平台歌单读取、音源票据、分段请求和播放队列。

按[本地启动说明](../../../README.md)启动Web和Spring Boot。浏览器用例默认连接`http://127.0.0.1:3000`，其他地址用`PLAYWRIGHT_BASE_URL`指定。运行`pnpm test:browser tests/b --workers=2`时，将`--output`指向仓库外临时目录。

`discovery.spec.ts`中的真实搜索用例需要把`PLAYWRIGHT_ACCOUNT_STATE`指向隔离库测试用户的Playwright登录态文件，可用`PLAYWRIGHT_SEARCH_QUERY`指定关键词。该文件含会话信息，应留在仓库外。缺少登录态时此项跳过。其余使用合成数据的浏览器测试可以独立运行。

手动联调时，在同一本站账号下分别授权网易云和酷狗。检查推荐、搜索和单曲排行的选择互不影响，再从混合歌单播放两平台的歌曲，进入全屏、拖动、返回、换绑。用另一浏览器登录同一账号，核对听歌记录和设置同步，队列和播放进度各自保留。真实扫码、短信、会员权限和私人歌单需另行核实。
