'use client'

import { useLayoutEffect, useRef } from 'react'
import { useAccountState } from '@/features/auth/useAccountState'
import { setPlaybackAccount } from './playbackPersistence'
import { usePlayerStore } from './playerStore'
import { toViewTrack } from '@/shared/lib/trackContract'

export function PlayerAccountRuntime() {
  const { session, isHydrated, isSwitching, playerData } = useAccountState()
  const accountId = session.activeAccount?.id
  const revision = session.revision
  const loadedScope = useRef<string | null>(null)

  useLayoutEffect(() => {
    const key = accountId ? accountId + ':' + revision : null
    if (!key || isSwitching || (loadedScope.current && loadedScope.current !== key)) {
      if (loadedScope.current) {
        loadedScope.current = null
        setPlaybackAccount(null)
        usePlayerStore.getState().resetAccount()
      }
    }
    if (!key || !accountId || isSwitching || !isHydrated || !playerData) return
    if (loadedScope.current === key) return

    loadedScope.current = key
    const snapshot = playerData.playback
    setPlaybackAccount({ accountId, revision }, snapshot.version)
    const store = usePlayerStore.getState()
    if (!snapshot.data) {
      store.resetAccount()
      return
    }
    const { currentTrack, queue, currentTimeMs, volume, mode } = snapshot.data
    store.hydratePlaybackState({
      currentTrackId: currentTrack?.id ?? null,
      currentTrack: currentTrack ? toViewTrack(currentTrack) : null,
      queueTrackIds: queue.map((item) => item.id),
      queueTracks: queue.map((item) => toViewTrack(item)),
      currentTime: currentTimeMs / 1000, volume, playMode: mode,
    }, playerData.library.map((item) => toViewTrack(item)))
  }, [accountId, revision, isHydrated, isSwitching, playerData])

  return null
}
