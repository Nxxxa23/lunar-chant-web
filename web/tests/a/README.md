# 账号与个人数据验收

在`web/`运行下列命令。浏览器用例使用合成账号和素材，通过请求拦截模拟平台及部分本站接口。要联调真实服务，按[后端运行说明](../../../server/README.md)准备隔离库，并配置与端口一致的`APP_PUBLIC_ORIGIN`。

```powershell
pnpm install --frozen-lockfile
pnpm typecheck
pnpm format:check
pnpm test:unit
pnpm build
pnpm exec playwright install chromium
pnpm start --hostname 127.0.0.1 --port 3090
```

另开终端运行浏览器测试。已启动的测试服务使用`PLAYWRIGHT_BASE_URL`指定的地址。

```powershell
$env:PLAYWRIGHT_BASE_URL = 'http://127.0.0.1:3090'
pnpm test:browser tests/a tests/contracts --workers=2 --output (Join-Path $env:TEMP ('lc-browser-' + [guid]::NewGuid()))
```

## 接口与测试

公开路由使用`/api/v1`前缀，内部路由使用`/internal/v1`前缀。`public-routes.test.ts`逐个加载路由并检查HTTP方法。`tests/contracts/http.json`提供跨模块请求与响应示例。

- `account-http.test.ts`和`account-login.spec.ts`覆盖注册、登录、授权尝试、重新授权、解绑和退出。登录时可以没有任何音乐平台绑定。
- `account-data-http.test.ts`、`account-preferences.test.ts`和`settings.spec.ts`检查本站头像与背景素材归属、版本冲突及本机状态。
- `playlist-http.test.ts`、`library-http.test.ts`和`favorites.spec.ts`检查远程清单、导入、按成员ID移除重复歌曲，以及本站红心写入。
- `history-http.test.ts`和`profile-music.spec.ts`检查播放事件、时区、个人资料与播放记录。原生数据库的并发和分页检查见后端测试。
- `tests/contracts/device.spec.ts`使用合成静音音频，检查跨浏览器、标签页、队列位置和本机进度。
