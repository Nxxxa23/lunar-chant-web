
'use client'

import Link from 'next/link'
import { MUSIC_ACCOUNTS_PATH } from '@/app/navigation'
import { Button } from '@/shared/ui/button'
import { useAccountState } from './useAccountState'

export function MusicAccountNotice({ compact = false }: { compact?: boolean }) {
  const { session, isSwitching, isHydrated } = useAccountState()
  if (!isHydrated || isSwitching || !session.user || session.activeAccount?.authorizationStatus === 'AUTHORIZED') return null
  const reauthorize = session.activeAccount?.authorizationStatus === 'REAUTH_REQUIRED'
  return (
    <div className={compact ? 'py-3' : 'mx-auto w-full max-w-6xl pt-10'}>
      <Button asChild variant="subtle" className="rounded-app-pill">
        <Link href={MUSIC_ACCOUNTS_PATH} transitionTypes={['browse-page']}>
          {reauthorize ? '重新授权音乐账号' : session.accounts.length ? '选择音乐账号' : '绑定音乐账号'}
        </Link>
      </Button>
    </div>
  )
}
