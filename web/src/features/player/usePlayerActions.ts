'use client'

import { useRef } from 'react'
import { accountGeneration, accountStore, isCurrentAccount, useAccountState } from '@/features/auth/useAccountState'
import { useSettingsStore } from '@/features/settings/settingsStore'
import { ApiError } from '@/shared/api/browser'
import { notify } from '@/shared/api/notice'
import { toViewTrack } from '@/shared/lib/trackContract'
import { isQualityProvider } from '@/shared/lib/playbackQuality'
import type { Track } from '@/shared/contracts'
import { getPlaybackScope } from './playbackPersistence'
import { playbackUnavailable } from './playbackAuthorization'
import { playbackFailure } from './playbackFailure'
import { resolveMedia } from './playerApi'
import { usePlayerStore } from './playerStore'

type PlayTrackInput = {
  track: Track
  queue: Track[]
  index?: number
  onResolvingChange?: (trackId: string | null) => void
  onPlaybackFailure?: (error: ApiError) => void
}

let activeSelection: AbortController | undefined

export function usePlayerActions() {
  const localSelection = useRef<AbortController | null>(null)
  const { session, isHydrated, isSwitching } = useAccountState()

  async function playTrackFromQueue({ track, queue, index, onResolvingChange, onPlaybackFailure }: PlayTrackInput): Promise<Track> {
    const scope = getPlaybackScope()
    const current = session.accounts.find((binding) => binding.provider === track.provider)
    if (!scope || !isHydrated || isSwitching || scope.account.accountId !== session.user?.id || scope.account.revision !== session.revision) {
      throw new DOMException('当前会话已变更', 'AbortError')
    }
    if (current?.authorizationStatus !== 'AUTHORIZED') {
      playbackUnavailable(track.provider)
      throw new DOMException('当前歌曲需要授权', 'AbortError')
    }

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
      const state = accountStore.getState()
      if (!state.playerData && !state.accountDataError && isQualityProvider(track.provider)) {
        await state.refreshAccount().catch(() => {})
        cancelIfStale()
      }
      const quality = isQualityProvider(track.provider) ? useSettingsStore.getState().playbackQuality?.[track.provider] : undefined
      const source = await resolveMedia(track, scope.account, signal, false, quality)
      cancelIfStale()
      const updated = source.preview ? track : { ...track, durationMs: source.durationMs ?? track.durationMs }
      const playable = toViewTrack(updated)
      const position = index ?? queue.indexOf(track)
      const items = queue.map((item, i) => i === position ? playable : toViewTrack(item))
      usePlayerStore.getState().playTrack(playable, items, position)
      return updated
    } catch (error) {
      cancelIfStale()
      if (error instanceof DOMException && error.name === 'AbortError') throw error
      if (error instanceof ApiError && (error.code === 'PLATFORM_REAUTH_REQUIRED' || error.code === 'PLATFORM_ACCOUNT_REQUIRED')) {
        playbackUnavailable(track.provider, false, error.code === 'PLATFORM_REAUTH_REQUIRED')
      } else {
        if (error instanceof ApiError) onPlaybackFailure?.(error)
        const failure = playbackFailure(error, '这首歌暂时无法播放')
        notify({ message: failure.message, tone: 'error', action: failure.retry ? {
          label: '重试', run: () => {
            if (getPlaybackScope() === scope) void playTrackFromQueue({ track, queue, index, onPlaybackFailure }).catch(() => {})
          },
        } : undefined })
      }
      throw new DOMException('未能播放当前歌曲', 'AbortError')
    } finally {
      if (activeSelection === selection) activeSelection = undefined
      if (localSelection.current === selection) onResolvingChange?.(null)
    }
  }

  return { playTrackFromQueue }
}
