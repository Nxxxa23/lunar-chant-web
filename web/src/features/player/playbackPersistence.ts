import { ApiError, requestJson } from '@/shared/api/browser'
import type { AccountContext, PlaybackStateData, Versioned } from '@/shared/contracts'

export type PlaybackSaveResult = 'saved' | 'skipped' | 'failed'

type Scope = { account: AccountContext; version: number | null; tail: Promise<void> }
let scope: Scope | null = null
let timer: ReturnType<typeof setTimeout> | undefined

export function setPlaybackAccount(account: AccountContext | null, version: number | null = 0) {
  clearTimeout(timer)
  timer = undefined
  scope = account ? { account, version, tail: Promise.resolve() } : null
}

export function getPlaybackScope() {
  return scope
}

export function persistPlayback(read: () => PlaybackStateData, delay = 0, keepalive = false): Promise<PlaybackSaveResult> {
  if (delay && timer) return Promise.resolve<PlaybackSaveResult>('skipped')
  clearTimeout(timer)
  timer = undefined
  const target = scope
  if (!target) return Promise.resolve<PlaybackSaveResult>('skipped')

  function scheduleWrite() {
    if (!target || scope !== target) return Promise.resolve<PlaybackSaveResult>('skipped')
    const pending = target.tail.then(async (): Promise<PlaybackSaveResult> => {
      if (scope !== target) return 'skipped'
      const data = read()
      const options = { account: target.account, keepalive }
      const readVersion = async () => (await requestJson<Versioned<PlaybackStateData>>('/me/playback-state', options)).version
      const write = () => requestJson<Versioned<PlaybackStateData>>('/me/playback-state', {
        ...options, method: 'PUT', json: { version: target.version, data },
      })
      try {
        if (target.version === null) {
          target.version = await readVersion()
          if (scope !== target || JSON.stringify(data) !== JSON.stringify(read())) return 'skipped'
        }
        target.version = (await write()).version
      } catch (error) {
        if (scope !== target || !(error instanceof ApiError) || error.code !== 'STATE_VERSION_CONFLICT') throw error
        const version = await readVersion()
        if (scope !== target || JSON.stringify(data) !== JSON.stringify(read())) return 'failed'
        target.version = version
        target.version = (await write()).version
      }
      return 'saved'
    }).catch((): PlaybackSaveResult => 'failed')
    target.tail = pending.then(() => undefined)
    return pending
  }

  if (!delay) return scheduleWrite()
  timer = setTimeout(() => { timer = undefined; void scheduleWrite() }, delay)
  return Promise.resolve<PlaybackSaveResult>('skipped')
}
