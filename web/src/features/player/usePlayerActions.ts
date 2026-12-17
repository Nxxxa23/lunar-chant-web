'use client'

import { useRef } from 'react'
import { useAccountState } from '@/features/auth/useAccountState'
import { toViewTrack } from '@/shared/lib/trackContract'
import type { Track } from '@/shared/contracts'
import { getPlaybackScope } from './playbackPersistence'
import { resolveMedia, writeLibraryTrack } from './playerApi'
import { usePlayerStore } from './playerStore'

type PlayTrackInput = {
  track: Track
  queue: Track[]
  addTrackToLibrary?: boolean
  onResolvingChange?: (trackId: string | null) => void
}

let activeSelection: AbortController | undefined

export function usePlayerActions() {
  const localSelection = useRef<AbortController | null>(null)
  const { session, isHydrated, isSwitching } = useAccountState()

  async function playTrackFromQueue({ track, queue, addTrackToLibrary = true, onResolvingChange }: PlayTrackInput): Promise<Track> {
    const scope = getPlaybackScope()
    const current = session.activeAccount
    if (!scope || !current || !isHydrated || isSwitching ||
        scope.account.accountId !== current.id || scope.account.revision !== session.revision) {
      throw new Error('请先登录音乐账号，再播放远程歌曲。')
    }
    if (track.provider !== current.provider) throw new Error('当前歌曲来源和登录账号不匹配。')

    activeSelection?.abort()
    const selection = new AbortController()
    activeSelection = selection
    localSelection.current = selection
    const cancelIfStale = () => {
      if (selection.signal.aborted || scope !== getPlaybackScope()) throw new DOMException('播放请求已切换', 'AbortError')
    }
    onResolvingChange?.(track.id)
    try {
      if (addTrackToLibrary) await writeLibraryTrack(track, scope.account, selection.signal)
      cancelIfStale()
      const source = await resolveMedia(track, scope.account, selection.signal)
      cancelIfStale()
      const updated = { ...track, durationMs: source.durationMs ?? track.durationMs }
      const saved = await writeLibraryTrack(updated, scope.account, selection.signal)
      cancelIfStale()
      const playable = toViewTrack(saved)
      usePlayerStore.getState().playTrack(playable, queue.map((item) => item.id === saved.id ? playable : toViewTrack(item)))
      return saved
    } finally {
      if (activeSelection === selection) activeSelection = undefined
      if (localSelection.current === selection) onResolvingChange?.(null)
    }
  }

  return { playTrackFromQueue }
}
