// RadiusToken 对应 tokens.css 里的 --radius-*，用于统一组件圆角语义。
// xs/sm 适合小按钮和输入框；md/lg 适合卡片；xl/2xl 适合大面板；pill 适合胶囊按钮。
export type RadiusToken = 'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl' | 'pill'

// ColorRole 描述颜色在 UI 中的职责，不直接绑定具体色值。
// 具体色值由 src/styles/tokens.css 管理，组件里优先用 Tailwind 映射类。
export type ColorRole =
  // bg 是应用最底层背景。
  | 'bg'
  // bgSoft 是比 bg 稍亮的背景层。
  | 'bgSoft'
  // sidebar 是左侧导航栏背景。
  | 'sidebar'
  // player 是底部播放器栏背景。
  | 'player'
  // panel 是普通卡片和面板背景。
  | 'panel'
  // panelStrong 是更强调的面板背景。
  | 'panelStrong'
  // text 是主要文字。
  | 'text'
  // muted 是次要文字。
  | 'muted'
  // subtle 是更弱的辅助文字。
  | 'subtle'
  // accent 是主强调色，比如进度条、选中态、主要按钮。
  | 'accent'
  // secondary 是辅助强调色，比如频谱或分类 chip。
  | 'secondary'

// ShadowToken 对应 tokens.css 里的 --shadow-*，用于统一阴影层级。
// shell 用于应用外壳；panel 用于面板；cover 用于专辑封面。
export type ShadowToken = 'shell' | 'panel' | 'cover'
