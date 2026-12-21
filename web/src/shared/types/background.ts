// 背景模式：default 使用内置渐变，video 使用用户导入的视频文件。
export type BackgroundMode = 'default' | 'image' | 'video'

// 背景铺放方式：
// cover 会铺满容器并裁切边缘；contain 会完整显示但可能留边；fill 会强制拉伸铺满。
export type BackgroundFit = 'cover' | 'contain' | 'fill'

// 背景视频播放策略：
// loop 表示自动静音循环；paused 表示先保留视频资源但不自动播放。
export type BackgroundPlayback = 'loop' | 'paused'

export interface AppBackgroundConfig {
  // mode 决定当前使用默认背景还是视频背景。
  mode: BackgroundMode
  // videoPath 保存本地视频路径；mode 为 default 时通常是 null。
  videoPath: string | null
  imagePath?: string | null
  // opacity 控制视频透明度，避免背景抢走 UI 可读性。
  opacity: number
  // blur 控制视频背景模糊强度，单位按像素传给 CSS filter。
  blur: number
  // fit 控制视频如何填充播放器窗口。
  fit: BackgroundFit
  // playback 控制视频背景是否自动循环播放。
  playback: BackgroundPlayback
}

export interface BackgroundSettings {
  // global 是整个应用的默认背景，音乐库、歌单、设置页都会使用它。
  global: AppBackgroundConfig
  // player 是播放器沉浸页独立背景，允许和全局背景不同。
  player: AppBackgroundConfig
}
