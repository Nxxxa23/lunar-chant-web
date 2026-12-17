# LunarChant Web

## 本地启动

在仓库根目录执行以下命令。前端使用 Node.js 24 LTS 和 `web/package.json`指定的`pnpm`版本。

```sh
cd web
pnpm install --frozen-lockfile
pnpm dev
```

浏览器打开 [http://localhost:3000](http://localhost:3000)。首页入口是`web/src/app/page.tsx`，`@/*`指向`web/src/`。

## 构建

在`web/`中运行`pnpm lint`检查代码，运行`pnpm build`构建。构建后运行`pnpm start --hostname 127.0.0.1 --port 3000`启动生产服务。
