import { ApiError, requestJson } from '@/shared/api/browser'
import type { HistoryEvent, Track } from '@/shared/contracts'
import { getPlaybackScope } from './playbackPersistence'

export function naturalPlaybackDelta(previous: number | null, current: number) {
  const delta = previous === null ? 0 : current - previous
  return Number.isFinite(delta) && delta > 0 && delta <= 5 ? delta : 0
}

export function createListeningHistory(track: Track) {
  const accountScope = getPlaybackScope()
  const id = crypto.randomUUID()
  const playedAt = new Date().toISOString()
  let acknowledged = -1
  let sentMs = 0
  let listenedMs = 0
  let pending: HistoryEvent | null = null
  let tail: Promise<void> = Promise.resolve()
  let retry: ReturnType<typeof setTimeout> | undefined

  function flush() {
    if (retry) clearTimeout(retry)
    retry = undefined
    tail = tail.then(async () => {
      if (!accountScope || getPlaybackScope() !== accountScope) return
      const currentMs = Math.floor(listenedMs)
      if (!pending && acknowledged >= 0 && currentMs === sentMs) return
      const event = pending ?? { track, playedAt, seq: acknowledged + 1, listenedMs: acknowledged < 0 ? 0 : currentMs }
      pending = event
      try {
        await requestJson('/history/events/' + id, {
          account: accountScope.account, method: 'PUT', json: event, keepalive: true,
        })
        acknowledged = event.seq
        sentMs = event.listenedMs
        pending = null
        if (sentMs < Math.floor(listenedMs)) flush()
      } catch (error) {
        if (getPlaybackScope() !== accountScope) return
        if (error instanceof ApiError && error.status < 500 && error.status !== 429) return
        retry = setTimeout(flush, 4_000)
      }
    })
  }

  return {
    flush,
    add(seconds: number) {
      listenedMs += seconds * 1000
      if (listenedMs - sentMs >= 5000 && !pending) flush()
    },
  }
}
