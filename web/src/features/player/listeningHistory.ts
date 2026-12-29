import { ApiError, requestJson } from '@/shared/api/browser'
import type { HistoryEvent, Track } from '@/shared/contracts'
import { notify } from '@/shared/api/notice'
import { browserUuid } from '@/shared/lib/browserUuid'
import { getPlaybackScope } from './playbackPersistence'

type Scope = NonNullable<ReturnType<typeof getPlaybackScope>>
const writers = new WeakMap<Scope, Set<() => Promise<void>>>()

export function naturalPlaybackDelta(previous: number | null, current: number, elapsed = 0) {
  const delta = previous === null ? 0 : current - previous
  return Number.isFinite(delta) && delta > 0 && delta <= Math.max(5, elapsed + 0.25) ? delta : 0
}

export async function flushListeningHistory() {
  const scope = getPlaybackScope()
  const active = scope && writers.get(scope)
  if (!active?.size) return
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      Promise.all([...active].map((flush) => flush())),
      new Promise<void>((resolve) => { timer = setTimeout(resolve, 3000) }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

export function createListeningHistory(track: Track, mediaUrl: string, position: () => number | null) {
  const scope = getPlaybackScope()
  if (!scope) throw new Error('当前未登录')
  const active = writers.get(scope) ?? new Set<() => Promise<void>>()
  writers.set(scope, active)
  const id = browserUuid()
  const playedAt = new Date().toISOString()
  let previous: number | null = null
  let sampledAt = 0
  let listenedMs = 0
  let sentMs = 0
  let seq = 0
  let pending: HistoryEvent | null = null
  let tail = Promise.resolve()
  let retry: ReturnType<typeof setTimeout> | undefined
  let finished = false
  let stopped = false

  function resume(time: number) {
    previous = time
    sampledAt = performance.now()
  }

  function sample(time: number | null) {
    if (time !== null && previous !== null) {
      const elapsed = (performance.now() - sampledAt) / 1000
      listenedMs += naturalPlaybackDelta(previous, time, elapsed) * 1000
      resume(time)
    }
  }

  function suspend(time: number | null) {
    sample(time)
    previous = null
  }

  // 首次登记与后续累计串行发送，重试沿用失败时的序号、时长和事件ID。
  function flush() {
    if (!finished) sample(position())
    const target = Math.round(listenedMs)
    tail = tail.then(async () => {
      clearTimeout(retry)
      retry = undefined
      while (!stopped && (pending || seq === 0 || sentMs < target)) {
        if (!scope || getPlaybackScope() !== scope) {
          active.delete(flush)
          return
        }
        pending ??= seq === 0
          ? { track, playedAt, seq, listenedMs: 0, mediaUrl }
          : { track, playedAt, seq, listenedMs: target }
        try {
          await requestJson('/history/events/' + id, {
            account: scope.account, method: 'PUT', json: pending, keepalive: true,
            signal: AbortSignal.timeout(12_000),
          })
        } catch (error) {
          if (getPlaybackScope() !== scope) return
          if (error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 429 && error.status !== 408) {
            stopped = true
            active.delete(flush)
            notify({ tone: 'warning', message: '这次播放记录未保存，请检查登录状态。' })
          } else {
            retry = setTimeout(flush, 4000)
          }
          return
        }
        sentMs = pending.listenedMs
        seq++
        pending = null
        if (typeof window !== 'undefined' && getPlaybackScope() === scope) {
          window.dispatchEvent(new CustomEvent('lunarchant:history-updated', { detail: { first: seq === 1 } }))
        }
      }
      if (finished && sentMs >= Math.round(listenedMs)) active.delete(flush)
    })
    return tail
  }

  active.add(flush)
  void flush()
  return {
    resume, suspend, flush,
    tick(time: number) {
      sample(time)
      if (!stopped && !retry && !pending && listenedMs - sentMs >= 5000) void flush()
    },
    finish() {
      suspend(position())
      finished = true
      return flush()
    },
  }
}
