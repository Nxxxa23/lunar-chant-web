import type { MusicProvider, Track } from '@/shared/contracts'
import type { KugouSearchTrack, RemotePlaylistTrack, Track as ViewTrack } from '@/shared/types'

type ProviderTrack = ViewTrack | RemotePlaylistTrack | KugouSearchTrack

export function normalizeProviderTrackKey(provider: MusicProvider, key: string): string {
  return provider === 'kugou' ? key.trim().toLowerCase() : key.trim()
}

export function trackId(provider: MusicProvider, key: string): string {
  const bytes = new TextEncoder().encode(normalizeProviderTrackKey(provider, key))
  const binary = Array.from(bytes, (byte) => String.fromCharCode(byte)).join('')
  return provider + ':' + btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

export function fromProviderTrack(provider: MusicProvider, track: ProviderTrack): Track | null {
  const data = track as Partial<ViewTrack>
  const rawKey = provider === 'kugou' ? data.kugouHash : provider === 'netease' ? data.neteaseId : data.qqSongMid
  if (!rawKey?.trim()) return null

  const key = normalizeProviderTrackKey(provider, rawKey)
  const providerData: Track['providerData'] = {}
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
    format: 'mp3',
    createdAt: now,
    updatedAt: now,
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
