import { requestJson } from '@/shared/api/browser'
import type { AccountContext, MediaSource, Track } from '@/shared/contracts'
import { getPlaybackScope } from './playbackPersistence'

const media = new Map<string, MediaSource>()
let activeScope: ReturnType<typeof getPlaybackScope>

export async function resolveMedia(track: Track, account: AccountContext, signal?: AbortSignal, refresh = false) {
  const scope = getPlaybackScope()
  if (scope !== activeScope) {
    activeScope = scope
    media.clear()
  }
  const cached = media.get(track.id)
  if (!refresh && cached && Date.parse(cached.expiresAt) > Date.now() + 3_000) return cached
  const resolved = await requestJson<MediaSource>('/music/tracks/' + encodeURIComponent(track.id) + '/source', {
    account, method: 'POST', json: { track }, signal,
  })
  if (getPlaybackScope() === scope && !signal?.aborted) {
    if (media.size >= 32) {
      const oldest = media.keys().next().value
      if (oldest) media.delete(oldest)
    }
    media.set(track.id, resolved)
  }
  return resolved
}

export function writeLibraryTrack(track: Track, account: AccountContext, signal?: AbortSignal) {
  return requestJson<Track>('/me/library/tracks/' + encodeURIComponent(track.id), {
    account, method: 'PUT', json: { track }, signal,
  })
}
