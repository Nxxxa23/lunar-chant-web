export interface ListeningHistoryItem {
  // trackId 指向歌曲库里的歌曲 id，用来回查封面、标题和歌手。
  trackId: string
  // playedAt 记录本次开始播放的时间，个人主页的“最近听歌”按它倒序展示。
  playedAt: string
}

export interface PersistedProfileState {
  // nickname 是用户自定义昵称，默认给一个温和的占位值。
  nickname: string
  // avatarDataUrl 直接保存头像图片的 data URL，避免依赖外部文件路径失效。
  avatarDataUrl: string | null
  // totalListeningSeconds 记录累计听歌总时长，单位秒。
  totalListeningSeconds: number
  // playCountByTrackId 记录每首歌累计有效播放次数。
  playCountByTrackId: Record<string, number>
  // recentHistory 保存最近播放记录，供个人主页展示最近听歌列表。
  recentHistory: ListeningHistoryItem[]
}
