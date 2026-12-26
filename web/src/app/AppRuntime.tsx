'use client'

import { Suspense, useEffect, type ReactNode } from 'react'
import { useAccountState } from '@/features/auth/useAccountState'
import { AccountGateScreen, AuthDialogGate } from '@/features/auth/AuthDialogGate'
import { AudioEngine } from '@/features/player/AudioEngine'
import { PlayerAccountRuntime } from '@/features/player/PlayerAccountRuntime'
import { usePlayerStore } from '@/features/player/playerStore'
import { UpdateToast } from '@/features/updates/UpdateToast'
import { useRouter } from 'next/navigation'
import { NoticeStack } from '@/shared/ui/NoticeStack'
import { notify } from '@/shared/api/notice'
import { AppErrorBoundary } from './AppErrorBoundary'

export function AppRuntime({ children, overlay, buildId }: { children: ReactNode; overlay: ReactNode; buildId: string }) {
  return (
    <AppErrorBoundary>
      <PlayerAccountRuntime />
      <AudioEngine />
      <Suspense fallback={<AccountGateScreen />}>
        <AuthDialogGate>
          {children}
          {overlay}
        </AuthDialogGate>
      </Suspense>
      <AccountFeedback />
      <UpdateToast buildId={buildId} />
    </AppErrorBoundary>
  )
}

function AccountFeedback() {
  const { session, accountDataError, playbackSaveError, refreshAccount } = useAccountState()
  const router = useRouter()
  useEffect(() => {
    const openPlaylist = (event: Event) => router.push('/favorites?id=' + encodeURIComponent((event as CustomEvent<string>).detail))
    window.addEventListener('lunarchant:playlist', openPlaylist)
    return () => window.removeEventListener('lunarchant:playlist', openPlaylist)
  }, [router])
  const playbackError = usePlayerStore((state) => state.playbackError)
  useEffect(() => {
    if (accountDataError) notify({ message: accountDataError, tone: 'error', action: {
      label: '重试音乐数据', run: () => void refreshAccount().catch(() => {}),
    } })
  }, [accountDataError, refreshAccount])
  useEffect(() => {
    if (playbackSaveError) notify({ message: playbackSaveError, tone: 'warning' })
  }, [playbackSaveError])
  useEffect(() => {
    if (playbackError) notify({ message: playbackError.message, tone: 'error', action: playbackError.retry ? {
      label: '重试播放', run: () => usePlayerStore.getState().play(),
    } : undefined })
  }, [playbackError])
  return <NoticeStack key={session.user?.storageKey ?? 'guest'} />
}
