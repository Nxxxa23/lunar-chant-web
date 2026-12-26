'use client'

import { useLayoutEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { MUSIC_ACCOUNTS_PATH } from '@/app/navigation'
import { useAccountState } from '@/features/auth/useAccountState'
import { getPlaybackScope, setPlaybackAccount } from './playbackPersistence'
import { usePlayerStore } from './playerStore'

export function PlayerAccountRuntime() {
  const { session, isHydrated, isSwitching, playbackSnapshot } = useAccountState()
  const router = useRouter()
  const loadedScope = useRef<string | null>(null)

  useLayoutEffect(() => {
    const { user, revision, accounts } = session
    const key = isHydrated && user ? user.storageKey + ':' + revision : null
    const store = usePlayerStore.getState()
    if (loadedScope.current !== key) {
      loadedScope.current = key
      setPlaybackAccount(key ? user : null, revision, accounts, () => router.push(MUSIC_ACCOUNTS_PATH))
      store.resetAccount()
    }
    const scope = getPlaybackScope()
    if (!scope || !key || isSwitching) return
    scope.bindings = accounts
    scope.qqAuthorizationAvailable = session.qqAuthorizationAvailable === true
    if (store.isPlaying && !accounts.some((item) => item.provider === store.currentTrack?.source && item.authorizationStatus === 'AUTHORIZED')) {
      store.skipUnavailable()
    }
    if (!playbackSnapshot || scope.version !== null) return
    scope.version = playbackSnapshot.version
    if (scope.dirty) void store.flushPlaybackState()
    else if (playbackSnapshot.data) store.hydratePlaybackState(playbackSnapshot.data)
  }, [session, isHydrated, isSwitching, playbackSnapshot, router])

  return null
}
