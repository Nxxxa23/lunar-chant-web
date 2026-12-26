'use client'

import { Suspense, useEffect, type ReactNode } from 'react'
import { useAccountState } from '@/features/auth/useAccountState'
import { AccountGateScreen, AuthDialogGate } from '@/features/auth/AuthDialogGate'
import { AudioEngine } from '@/features/player/AudioEngine'
import { PlayerAccountRuntime } from '@/features/player/PlayerAccountRuntime'
import { usePlayerStore } from '@/features/player/playerStore'
import { UpdateToast } from '@/features/updates/UpdateToast'
import { AppErrorBoundary } from './AppErrorBoundary'
import { PROFILE_PATH } from './navigation'

export function AppRuntime({ children, overlay, buildId }: { children: ReactNode; overlay: ReactNode; buildId: string }) {
  useEffect(() => {
    function handleTab(event: KeyboardEvent) {
      if (event.key !== 'Tab' || ['/login', '/register', PROFILE_PATH].includes(window.location.pathname)) return
      event.preventDefault()
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    }
    window.addEventListener('keydown', handleTab, true)
    return () => window.removeEventListener('keydown', handleTab, true)
  }, [])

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
  const { accountDataError, playbackSaveError, refreshAccount } = useAccountState()
  const playbackError = usePlayerStore((state) => state.playbackError)
  if (!accountDataError && !playbackSaveError && !playbackError) return null
  return (
    <div className="fixed bottom-6 right-6 z-[130] rounded-app-xl border border-app-border bg-app-panel-strong p-4 text-sm text-app-text" role="alert">
      {playbackSaveError ? <p>{playbackSaveError}</p> : null}
      {playbackError ? (
        <p>{playbackError} <button className="underline" type="button" onClick={() => usePlayerStore.getState().play()}>重试播放</button></p>
      ) : null}
      {accountDataError ? (
        <p>音乐数据加载失败。 <button className="underline" aria-label="重试音乐数据" type="button" onClick={() => void refreshAccount().catch(() => {})}>重试</button></p>
      ) : null}
    </div>
  )
}
