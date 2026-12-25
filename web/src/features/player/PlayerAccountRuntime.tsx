'use client'

import { useLayoutEffect, useRef } from 'react'
import { useAccountState } from '@/features/auth/useAccountState'
import { getPlaybackScope, setPlaybackAccount } from './playbackPersistence'
import { usePlayerStore } from './playerStore'
import { toViewTrack } from '@/shared/lib/trackContract'

export function PlayerAccountRuntime() {
  const { session, isHydrated, isSwitching, playerData, playbackSnapshot } = useAccountState()
  const accountId = session.activeAccount?.id
  const revision = session.revision
  const userId = session.user?.id
  const loadedScope = useRef<string | null>(null)
  const restoredScope = useRef<string | null>(null)

  useLayoutEffect(() => {
    const key = isHydrated && userId && accountId ? `${userId}:${accountId}:${revision}` : null
    const store = usePlayerStore.getState()
    if (loadedScope.current !== key) {
      loadedScope.current = key
      restoredScope.current = null
      setPlaybackAccount(key && accountId ? { accountId, revision } : null, null)
      store.resetAccount()
    }
    if (!key || isSwitching || !playbackSnapshot || restoredScope.current === key) return

    restoredScope.current = key
    const snapshot = playbackSnapshot
    const scope = getPlaybackScope()
    if (scope?.version === null) scope.version = snapshot.version
    if (!snapshot.data || store.currentTrack) return
    const { currentTrack, queue, currentTimeMs, volume, mode } = snapshot.data
    store.hydratePlaybackState({
      currentTrackId: currentTrack?.id ?? null,
      currentTrack: currentTrack ? toViewTrack(currentTrack) : null,
      queueTrackIds: queue.map((item) => item.id),
      queueTracks: queue.map((item) => toViewTrack(item)),
      currentTime: currentTimeMs / 1000, volume, playMode: mode,
    }, (playerData?.library ?? []).map((item) => toViewTrack(item)))
  }, [userId, accountId, revision, isHydrated, isSwitching, playerData, playbackSnapshot])

  return null
}
