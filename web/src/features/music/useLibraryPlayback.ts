'use client'

import { useState } from 'react'
import { isCurrentAccount } from '@/features/auth/useAccountState'
import { usePlayerActions } from '@/features/player/usePlayerActions'
import { usePlayerStore } from '@/features/player/playerStore'
import { getErrorMessage } from '@/shared/lib/error'
import type { AccountContext, Track } from '@/shared/contracts'

export function useLibraryPlayback(
  account: AccountContext | null,
  queue: Track[],
  setErrorMessage: (message: string | null) => void,
) {
  const currentTrackId = usePlayerStore((state) => state.currentTrack?.id)
  const { playTrackFromQueue } = usePlayerActions()
  const [resolvingTrackId, setResolvingTrackId] = useState<string | null>(null)

  async function play(track: Track) {
    if (!account || !isCurrentAccount(account) || resolvingTrackId === track.id) return
    setErrorMessage(null)
    try {
      await playTrackFromQueue({
        track,
        queue,
        addTrackToLibrary: false,
        onResolvingChange: setResolvingTrackId,
      })
    } catch (error) {
      if (isCurrentAccount(account) && !(error instanceof DOMException && error.name === 'AbortError')) {
        setErrorMessage(getErrorMessage(error, '播放失败，请稍后重试。'))
      }
    }
  }

  return { currentTrackId, resolvingTrackId, play }
}
