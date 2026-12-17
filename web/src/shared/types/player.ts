import type { Track } from './track'
import type { AppBackgroundConfig } from './background'

// 播放器沉浸模式：
// cover-visualizer 以封面和频谱为中心；lyrics-focus 以歌词滚动和高亮为中心。
export type PlayerMode = 'cover-visualizer' | 'lyrics-focus'

export interface PlayerState {
  // currentTrack 是当前正在播放或准备播放的歌曲；没有歌曲时为 null。
  currentTrack: Track | null
  // queue 是当前播放队列，上一首/下一首都从这里计算。
  queue: Track[]
  // isPlaying 表示音频当前是否处于播放状态。
  isPlaying: boolean
  // volume 是前端音量，建议范围 0 到 1。
  volume: number
  // mode 控制沉浸播放器显示封面可视化还是歌词聚焦模式。
  mode: PlayerMode
  // playerBackground 是播放器页面独立背景配置，可以覆盖全局背景。
  playerBackground: AppBackgroundConfig
}
