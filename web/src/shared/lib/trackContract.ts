import type { MusicProvider, Track } from '@/shared/contracts'
import type { KugouSearchTrack, PlaybackRequirement, RemotePlaylistTrack, Track as ViewTrack } from '@/shared/types'
import type { TrackMembership } from '@/shared/types/track'

type ProviderTrack = ViewTrack | RemotePlaylistTrack | KugouSearchTrack

export function normalizeProviderTrackKey(provider: MusicProvider, key: string): string {
  return provider === 'kugou' ? key.trim().toLowerCase() : key.trim()
}

export function trackId(provider: MusicProvider, key: string): string {
  const bytes = new TextEncoder().encode(normalizeProviderTrackKey(provider, key))
  const binary = Array.from(bytes, (byte) => String.fromCharCode(byte)).join('')
  return provider + ':' + btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

export function trackPlaybackRequirement(track: Track): PlaybackRequirement | undefined {
  const requirement = track.providerData.playbackRequirement
  return requirement === 'vip' || requirement === 'purchase' ? requirement : undefined
}

export function playbackMembership(provider: MusicProvider, value: unknown): TrackMembership | undefined {
  if (provider === 'netease') {
    if (value === 'netease-vip' || value === '黑胶VIP') return 'netease-vip'
    if (value === 'netease-svip' || value === '黑胶SVIP') return 'netease-svip'
    if (value === 'netease-listen' || value === '畅听会员') return 'netease-listen'
  }
  if (provider === 'kugou') {
    if (value === 'kugou-vip' || value === '豪华VIP') return 'kugou-vip'
    if (value === 'kugou-svip' || value === '超级VIP') return 'kugou-svip'
    if (value === 'kugou-music' || value === '音乐包') return 'kugou-music'
  }
  if (provider === 'qq') {
    if (value === 'qq-music' || value === '音乐包') return 'qq-music'
    if (value === 'qq-green' || value === '绿钻会员' || value === '豪华绿钻' || value === '豪华绿钻会员') return 'qq-green'
    if (value === 'qq-super' || value === '超级会员') return 'qq-super'
  }
}

export function membershipFromPlaybackMessage(provider: MusicProvider, message: unknown): TrackMembership | undefined {
  if (typeof message !== 'string' || !/完整播放|完整收听|播放完整版/.test(message)) return
  const names = message.match(/黑胶SVIP|黑胶VIP|畅听会员|超级VIP|豪华VIP|音乐包|豪华绿钻|绿钻会员|超级会员/g)
  // 一条消息同时列出多个套餐时无法确定哪些是最低要求。
  if (names && new Set(names).size === 1) return playbackMembership(provider, names[0])
}

export function fromProviderTrack(provider: MusicProvider, track: ProviderTrack): Track | null {
  const data = track as Partial<ViewTrack>
  const rawKey = provider === 'kugou' ? data.kugouHash : provider === 'netease' ? data.neteaseId : data.qqSongMid
  if (!rawKey?.trim()) return null

  const key = normalizeProviderTrackKey(provider, rawKey)
  const providerData: Track['providerData'] = {}
  if (track.playbackRequirement) providerData.playbackRequirement = track.playbackRequirement
  if (data.playbackMembership && track.playbackRequirement === 'vip') providerData.playbackMembership = data.playbackMembership
  if (provider === 'kugou' && data.kugouMixSongId) providerData.mixSongId = data.kugouMixSongId
  if (provider === 'qq' && data.qqSongId) providerData.songId = data.qqSongId
  if (provider === 'qq' && data.qqMediaMid) providerData.mediaMid = data.qqMediaMid

  return {
    id: trackId(provider, key),
    provider,
    providerTrackKey: key,
    title: track.title,
    artists: track.artist ? track.artist.split(/\s+\/\s+/).filter(Boolean) : [],
    album: track.album || null,
    coverUrl: track.coverUrl || null,
    durationMs: Number.isFinite(track.duration) && track.duration > 0 ? Math.round(track.duration * 1000) : null,
    providerData,
  }
}

export function toViewTrack(track: Track, audioUrl = ''): ViewTrack {
  const now = new Date().toISOString()
  return {
    id: track.id,
    source: track.provider,
    title: track.title,
    artist: track.artists.join(' / '),
    album: track.album ?? '',
    duration: (track.durationMs ?? 0) / 1000,
    coverUrl: track.coverUrl,
    audioUrl,
    format: track.provider === 'qq' ? 'unknown' : 'mp3',
    createdAt: now,
    updatedAt: now,
    playbackRequirement: trackPlaybackRequirement(track),
    playbackMembership: playbackMembership(track.provider, track.providerData.playbackMembership),
    ...(track.provider === 'netease' ? { neteaseId: track.providerTrackKey } : {}),
    ...(track.provider === 'kugou' ? {
      kugouHash: track.providerTrackKey,
      kugouMixSongId: typeof track.providerData.mixSongId === 'string' ? track.providerData.mixSongId : undefined,
    } : {}),
    ...(track.provider === 'qq' ? {
      qqSongMid: track.providerTrackKey,
      qqSongId: typeof track.providerData.songId === 'string' ? track.providerData.songId : undefined,
      qqMediaMid: typeof track.providerData.mediaMid === 'string' ? track.providerData.mediaMid : undefined,
    } : {}),
  }
}
