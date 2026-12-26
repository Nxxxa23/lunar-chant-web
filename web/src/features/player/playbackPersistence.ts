import { notify } from '@/shared/api/notice'
import { writeDevicePlayback } from '@/shared/lib/deviceState'
import type { AccountContext, AccountSummary, PlaybackStateData, SessionView } from '@/shared/contracts'

export type PlaybackSaveResult = 'saved' | 'skipped' | 'failed'
type User = NonNullable<SessionView['user']>
type Scope = {
  account: AccountContext
  user: User
  bindings: AccountSummary[]
  qqAuthorizationAvailable: boolean
  manageAccounts: () => void
  version: number | null
  tail: Promise<void>
  failed: boolean
  dirty: boolean
}
let scope: Scope | null = null
let timer: ReturnType<typeof setTimeout> | undefined

export function setPlaybackAccount(user: User | null, revision: number, bindings: AccountSummary[], manageAccounts: () => void) {
  clearTimeout(timer)
  timer = undefined
  scope = user ? {
    user, account: { accountId: user.id, revision }, bindings, manageAccounts, qqAuthorizationAvailable: false,
    version: null, tail: Promise.resolve(), failed: false, dirty: false,
  } : null
}

export function getPlaybackScope() {
  return scope
}

export function persistPlayback(read: () => PlaybackStateData, delay = 0, flush = false): Promise<PlaybackSaveResult> {
  const target = scope
  if (!target) return Promise.resolve('skipped')
  if (!flush) target.dirty = true
  if (delay && timer) return Promise.resolve('skipped')
  clearTimeout(timer)
  timer = undefined

  function scheduleWrite() {
    if (!target || scope !== target) return Promise.resolve<PlaybackSaveResult>('skipped')
    const pending = target.tail.then(async (): Promise<PlaybackSaveResult> => {
      if (scope !== target || !target.dirty || target.version === null) return 'skipped'
      target.dirty = false
      try {
        target.version = await writeDevicePlayback(target.user, target.version, read())
        target.failed = false
        return 'saved'
      } catch {
        target.dirty = true
        if (scope === target && !target.failed) {
          notify({ tone: 'warning', message: '本机播放状态未保存，请检查浏览器存储或刷新后重试。' })
        }
        target.failed = true
        return 'failed'
      }
    })
    target.tail = pending.then(() => undefined)
    return pending
  }

  if (!delay) return scheduleWrite()
  timer = setTimeout(() => { timer = undefined; void scheduleWrite() }, delay)
  return Promise.resolve('skipped')
}
