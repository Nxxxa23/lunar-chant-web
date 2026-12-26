import { playbackRequest } from './playbackAuthorization'
import { requestJson } from '@/shared/api/browser'
import type { AccountContext, LyricsResult, TimedLyricLine } from '@/shared/contracts'
import { fromProviderTrack } from '@/shared/lib/trackContract'
import type { Track } from '@/shared/types'

const lyricCache = new Map<string, TimedLyricLine[]>()
const MAX_LYRICS = 120

export async function loadTrackLyricsForSession(track: Track | null, account: AccountContext | null, signal?: AbortSignal) {
  if (!track?.source || !account) return []
  const current = fromProviderTrack(track.source, track)
  if (!current) return []

  const authorization = playbackRequest(account, current.provider)
  const key = authorization.key + ':' + current.id
  const cached = lyricCache.get(key)
  if (cached) {
    lyricCache.delete(key)
    lyricCache.set(key, cached)
    return cached
  }
  const { lines } = await requestJson<LyricsResult>('/music/tracks/' + encodeURIComponent(current.id) + '/lyrics', {
    account, headers: authorization.headers, method: 'POST', json: { track: current }, signal,
  })
  authorization.check()
  if (lines.length && !signal?.aborted) {
    if (lyricCache.size >= MAX_LYRICS) {
      const oldest = lyricCache.keys().next().value
      if (oldest) lyricCache.delete(oldest)
    }
    lyricCache.set(key, lines)
  }
  return lines
}
