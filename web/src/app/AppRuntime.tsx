'use client'

import { useEffect, type ReactNode } from 'react'
import { AuthDialogGate } from '@/features/auth/AuthDialogGate'
import { AudioEngine } from '@/features/player/AudioEngine'
import { PlayerAccountRuntime } from '@/features/player/PlayerAccountRuntime'
import { UpdateToast } from '@/features/updates/UpdateToast'
import { AppErrorBoundary } from './AppErrorBoundary'

export function AppRuntime({ children, overlay, buildId }: { children: ReactNode; overlay: ReactNode; buildId: string }) {
  useEffect(() => {
    function handleTab(event: KeyboardEvent) {
      if (event.key !== 'Tab') return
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
      {children}
      {overlay}
      <AuthDialogGate />
      <UpdateToast buildId={buildId} />
    </AppErrorBoundary>
  )
}
