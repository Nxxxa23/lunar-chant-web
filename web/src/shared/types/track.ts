import type { MembershipTier, PlaybackQuality } from '../lib/playbackQuality'

// 音源解析前，曲目元数据无法确定浏览器最终收到的格式。
export type AudioFormat = 'unknown' | 'mp3' | 'm4a' | 'flac' | 'ogg' | 'mp4'

export type TrackSource = 'kugou' | 'netease' | 'qq'
export type PlaybackRequirement = 'vip' | 'purchase'
export type TrackMembership = Exclude<MembershipTier, 'none' | 'unknown' | 'other'>

export interface Track {
  // id 是歌曲的稳定标识；酷狗歌曲优先使用 hash 生成。
  id: string
  // source 表示歌曲来自哪个远程音乐源。
  source?: TrackSource
  // title 是歌曲名。
  title: string
  // artist 是歌手名。
  artist: string
  // album 是专辑名。
  album: string
  // duration 是歌曲时长，单位是秒。
  duration: number
  // audioUrl 是 renderer 交给 <audio src> 播放的 URL；酷狗 URL 可能过期，所以播放前会重新解析。
  audioUrl: string
  audioBackupUrls?: string[]
  // coverUrl 是封面展示 URL。
  coverUrl: string | null
  // format 是音频格式，用于筛选、展示和扫描校验。
  format: AudioFormat
  // kugouHash 是酷狗歌曲 hash，后续解析播放地址和歌词时使用。
  kugouHash?: string
  // kugouMixSongId 是酷狗 mixSongId / album_audio_id，后续获取详情时使用。
  kugouMixSongId?: string
  kugouFileId?: string
  neteaseId?: string
  qqSongMid?: string
  qqSongId?: string
  qqMediaMid?: string
  playbackRequirement?: PlaybackRequirement
  playbackMembership?: TrackMembership
  resolvedQuality?: PlaybackQuality
  // createdAt 是歌曲加入音乐列表的时间。
  createdAt: string
  // updatedAt 是歌曲信息最近更新的时间。
  updatedAt: string
}
