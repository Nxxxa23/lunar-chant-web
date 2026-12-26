
'use client'

import { usePathname, useRouter } from 'next/navigation'
import { useEffect, type ReactNode } from 'react'
import { Button } from '@/shared/ui/button'
import { useAccountState, useInitializeAccount } from './useAccountState'

export function AuthDialogGate({ children }: { children: ReactNode }) {
  useInitializeAccount()
  const pathname = usePathname()
  const router = useRouter()
  const { session, isHydrated, hydrationError, refreshAccount } = useAccountState()
  const authPage = pathname === '/login' || pathname === '/register'

  useEffect(() => {
    if (isHydrated && !session.user && !authPage) {
      const next = window.location.pathname + window.location.search + window.location.hash
      router.replace(`/login?next=${encodeURIComponent(next)}`)
    }
  }, [authPage, isHydrated, pathname, router, session.user])

  if (hydrationError) return <AccountGateScreen error={hydrationError} retry={() => void refreshAccount().catch(() => {})} />
  const ready = authPage || (isHydrated && session.user)
  return (
    <>
      {!ready && <AccountGateScreen />}
      {/* 保留两个路由槽，由各页面在会话确认后挂载账号内容。 */}
      {children}
    </>
  )
}

export function AccountGateScreen({ error, retry }: { error?: string | null; retry?: () => void }) {
  return (
    <div className="grid min-h-screen place-items-center bg-app-bg px-6 text-app-text">
      <div className="w-full max-w-md rounded-app-3xl border border-app-border bg-app-panel-strong p-8">
        {retry ? (
          <>
            <p role="alert" className="break-words">{error ?? '登录状态加载失败，请重试。'}</p>
            <Button className="mt-4 rounded-app-pill" onClick={retry}>重试</Button>
          </>
        ) : <p role="status">正在加载登录状态…</p>}
      </div>
    </div>
  )
}
