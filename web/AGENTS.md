<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

## 前端视觉与交互

新增或修改用户可见界面时，以当前运行的LunarChant和同类组件为参照。默认沿用站内已有的布局、字体、配色、材质和交互，可按任务改善局部留白、信息密度、对比度和窄屏布局。

### 开工前选参照

先找最相近的站内页面或控件，查看它在浏览器里的表现和对应源码。对照内容起点、标题层级、行高、封面比例、圆角、面板层级与操作位置。按改动范围选参照。

| 要改的界面 | 优先对照 |
| --- | --- |
| 页壳、导航、内容区 | [应用布局](src/app/AppLayout.tsx)、[顶部导航](src/app/TopNavigation.tsx)、[推荐页](src/features/recommend/RecommendPage.tsx) |
| 歌单网格、歌曲列表、搜索 | [歌单页](src/features/favorites/FavoritesPage.tsx)、[顶栏搜索](src/app/AppSearchBar.tsx)、[媒体卡片](src/shared/ui/MediaCard.tsx)、[歌曲行](src/shared/ui/TrackListRow.tsx) |
| 按钮、平台切换、弹窗、临时提示 | [按钮变体](src/shared/ui/button-variants.ts)、[共享界面组件](src/shared/ui)中的`PlatformSelector`、`AppDialog`和`NoticeStack` |
| 底部播放器、全屏播放与抽屉 | [迷你播放器](src/features/player/MiniPlayer.tsx)、[全屏播放器](src/features/player/FullScreenPlayerPage.tsx)、[播放器面板样式](src/features/player/shared/playerPanelStyles.ts) |

### 实现时复用

- 优先复用现有组件及其变体。文字、表面、边框、强调色、圆角、阴影和模糊使用[设计变量](src/styles/tokens.css)提供的语义类，例如`text-app-muted`、`bg-app-panel`和`rounded-app-xl`。扩展共享样式前，先看现有调用页面。
- 延续应用壳层的背景、胶囊导航、底部播放器和内容留白。玻璃效果沿用同类面板的层级，歌曲列表的封面、标题和操作列沿用歌曲行布局。专辑封面上的控件用播放器专用样式。
- 字体沿用应用默认设置，图标沿用`lucide-react`，动效和可见焦点参考[全局样式](src/app/globals.css)。涉及交互时检查键盘和触屏操作，以及改动涉及的选中、禁用、加载、空列表和错误状态。

### 交付前看实际界面

- 用浏览器打开改动后的界面。新增页面、重排布局或修改公共样式时，对照原页面或同类页面截图，比较时统一视口、主题和数据条件。小改可直接复查受影响的控件和状态。
- 日间、夜间各看一次，桌面与手机宽度各看一次（常用样本为`1440×900`和`390×844`）。涉及主题色、背景或半透明面板时，再换一组自定义强调色和背景，检查文字对比度。涉及布局或浮层时，检查截断、横向溢出，以及弹窗或提示是否遮住主要操作。
- 修改共享组件或样式时，连同至少一个受影响的现有页面复查。交付时写明参照页面、实查场景和未验证项。新增或重排界面时附截图。
