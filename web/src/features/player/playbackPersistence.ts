import { ApiError, requestJson } from '@/shared/api/browser'
import type { AccountContext, PlaybackStateData, Versioned } from '@/shared/contracts'

type Scope = { account: AccountContext; version: number; tail: Promise<void> }
let scope: Scope | null = null
let timer: ReturnType<typeof setTimeout> | undefined

export function setPlaybackAccount(account: AccountContext | null, version = 0) {
  clearTimeout(timer)
  timer = undefined
  scope = account ? { account, version, tail: Promise.resolve() } : null
}

export function getPlaybackScope() {
  return scope
}

export function persistPlayback(read: () => PlaybackStateData, delay = 0, keepalive = false): Promise<void> {
  if (delay && timer) return Promise.resolve()
  clearTimeout(timer)
  timer = undefined
  const target = scope
  if (!target) return Promise.resolve()

  function scheduleWrite() {
    if (!target || scope !== target) return Promise.resolve()
    target.tail = target.tail.then(async () => {
      if (scope !== target) return
      const data = read()
      const options = { account: target.account, keepalive }
      const write = () => requestJson<Versioned<PlaybackStateData>>('/me/playback-state', {
        ...options, method: 'PUT', json: { version: target.version, data },
      })
      try {
        target.version = (await write()).version
      } catch (error) {
        if (scope !== target || !(error instanceof ApiError) || error.code !== 'STATE_VERSION_CONFLICT') return
        const remote = await requestJson<Versioned<PlaybackStateData>>('/me/playback-state', options)
        if (scope !== target) return
        target.version = remote.version
        if (JSON.stringify(data) === JSON.stringify(read())) target.version = (await write()).version
      }
    }).catch(() => undefined)
    return target.tail
  }

  if (!delay) return scheduleWrite()
  timer = setTimeout(() => { timer = undefined; void scheduleWrite() }, delay)
  return Promise.resolve()
}
