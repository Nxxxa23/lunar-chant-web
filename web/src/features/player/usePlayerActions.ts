'use client'

import { useRef } from 'react'
import { accountGeneration, accountStore, isCurrentAccount, useAccountState } from '@/features/auth/useAccountState'
import { toViewTrack } from '@/shared/lib/trackContract'
import type { Track } from '@/shared/contracts'
import { getPlaybackScope } from './playbackPersistence'
import { resolveMedia, writeLibraryTrack } from './playerApi'
import { usePlayerStore } from './playerStore'

type PlayTrackInput = {
  track: Track
  queue: Track[]
  onResolvingChange?: (trackId: string | null) => void
}

let activeSelection: AbortController | undefined

export function usePlayerActions() {
  const localSelection = useRef<AbortController | null>(null)
  const { session, isHydrated, isSwitching } = useAccountState()

  async function playTrackFromQueue({ track, queue, onResolvingChange }: PlayTrackInput): Promise<Track> {
    const scope = getPlaybackScope()
    const current = session.activeAccount
    if (!scope || !current || !isHydrated || isSwitching ||
        scope.account.accountId !== current.id || scope.account.revision !== session.revision) {
      throw new Error('请先绑定或选择音乐账号。')
    }
    if (current.authorizationStatus === 'REAUTH_REQUIRED') throw new Error('请在账号设置中重新授权音乐账号。')
    if (track.provider !== current.provider) throw new Error('当前歌曲来源和登录账号不匹配。')

    activeSelection?.abort()
    const selection = new AbortController()
    const signal = AbortSignal.any([selection.signal, accountGeneration(scope.account)])
    activeSelection = selection
    localSelection.current = selection
    const cancelIfStale = () => {
      if (signal.aborted || scope !== getPlaybackScope() || !isCurrentAccount(scope.account)) throw new DOMException('播放请求已切换', 'AbortError')
    }
    onResolvingChange?.(track.id)
    try {
      const source = await resolveMedia(track, scope.account, signal)
      cancelIfStale()
      const updated = { ...track, durationMs: source.durationMs ?? track.durationMs }
      const playable = toViewTrack(updated)
      usePlayerStore.getState().playTrack(playable, queue.map((item) => item.id === updated.id ? playable : toViewTrack(item)))
      void writeLibraryTrack(updated, scope.account, accountGeneration(scope.account)).catch(() => {
        if (isCurrentAccount(scope.account)) {
          accountStore.setState({ playbackSaveError: '当前歌曲写入本站曲库失败。' })
        }
      })
      return updated
    } finally {
      if (activeSelection === selection) activeSelection = undefined
      if (localSelection.current === selection) onResolvingChange?.(null)
    }
  }

  return { playTrackFromQueue }
}
