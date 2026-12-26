import { ApiError, requestJson } from '@/shared/api/browser'
import type { AccountContext, MediaSource, Track } from '@/shared/contracts'
import { playbackRequest } from './playbackAuthorization'
import { getPlaybackScope } from './playbackPersistence'
import type { PlaybackQuality } from '@/shared/lib/playbackQuality'

const media = new Map<string, MediaSource>()
let activeScope: ReturnType<typeof getPlaybackScope>

export async function resolveMedia(track: Track, account: AccountContext, signal?: AbortSignal, refresh = false, quality?: PlaybackQuality) {
  const scope = getPlaybackScope()
  if (scope !== activeScope) {
    activeScope = scope
    media.clear()
  }
  const authorization = playbackRequest(account, track.provider)
  const key = authorization.key + ':' + track.id + ':' + (quality ?? 'auto')
  const cached = media.get(key)
  if (!refresh && cached && Date.parse(cached.expiresAt) > Date.now() + 3_000) return cached
  const resolved = await requestJson<MediaSource>('/music/tracks/' + encodeURIComponent(track.id) + '/source', {
    account, headers: authorization.headers, method: 'POST', json: { track, quality }, signal,
  })
  authorization.check()
  if (getPlaybackScope() === scope && !signal?.aborted) {
    if (media.size >= 32) {
      const oldest = media.keys().next().value
      if (oldest) media.delete(oldest)
    }
    media.set(key, resolved)
  }
  return resolved
}

export async function readMediaFailure(mediaUrl: string, signal: AbortSignal) {
  const prefix = '/api/v1/media/audio/'
  if (!mediaUrl.startsWith(prefix) || !/^[A-Za-z0-9_-]+$/.test(mediaUrl.slice(prefix.length))) return null
  try {
    const response = await fetch(mediaUrl, {
      headers: { Range: 'bytes=0-0' },
      cache: 'no-store',
      signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]),
    })
    if (response.ok || !response.headers.get('Content-Type')?.includes('application/json')) {
      await response.body?.cancel()
      return null
    }
    const body = await response.json()
    if (typeof body?.code === 'string' && typeof body.message === 'string' && typeof body.requestId === 'string') {
      return new ApiError(response.status, body)
    }
  } catch {
    // 请求失败或响应不是站内错误时，由调用者使用浏览器的错误信息。
  }
  return null
}
