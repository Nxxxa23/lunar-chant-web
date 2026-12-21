'use client'

import { usePathname } from 'next/navigation'
import { AccountSessionError, LoginPage } from './LoginPage'
import { useAccountState, useInitializeAccount } from './useAccountState'

export function AuthDialogGate() {
  useInitializeAccount()
  const pathname = usePathname()
  const { session, isHydrated, hydrationError } = useAccountState()

  if (pathname === '/login' || (isHydrated ? session.activeAccount : !hydrationError)) return null

  return (
    <div aria-label="音乐账号登录" aria-modal="true" className="fixed inset-0 z-[400] grid place-items-center bg-app-modal-backdrop px-6 py-8 backdrop-blur-xl" role="dialog">
      <div className="flex w-full max-w-6xl justify-center">
        {isHydrated ? <LoginPage key={pathname} embedded /> : <AccountSessionError />}
      </div>
    </div>
  )
}
