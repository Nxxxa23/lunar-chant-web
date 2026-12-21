'use client'

import { CheckCircle2 } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useEffect, useEffectEvent, useState } from 'react'
import { cn } from '@/shared/lib/utils'
import type { AccountSummary } from '@/shared/contracts'
import { Button } from '@/shared/ui/button'
import { KugouLoginPanel, NeteaseLoginPanel, SavedAccountSwitcher, StatusMessages } from './LoginPanels'
import { authErrorMessage, providerLabels } from './loginSessionUtils'
import { useAccountState, useInitializeAccount } from './useAccountState'
import { useNeteaseLoginFlow } from './useNeteaseLoginFlow'
import { useSmsLoginFlow } from './useSmsLoginFlow'

interface LoginPageProps {
  embedded?: boolean
}

type LoginTab = 'kugou' | 'netease'

export function LoginPage({ embedded = false }: LoginPageProps) {
  useInitializeAccount()
  const { isHydrated } = useAccountState()
  return isHydrated ? <LoginContent embedded={embedded} /> : <AccountSessionError />
}

export function AccountSessionError() {
  const { hydrationError, refreshAccount } = useAccountState()
  if (!hydrationError) return null

  return (
    <div className="mx-auto w-full max-w-lg rounded-app-3xl border border-app-border bg-app-panel-strong p-8 text-app-text shadow-app-cover backdrop-blur-app-panel">
      <p role="alert">{hydrationError}</p>
      <Button className="mt-4 rounded-app-pill" type="button" onClick={() => void refreshAccount().catch(() => {})}>
        重试
      </Button>
    </div>
  )
}

function LoginContent({ embedded }: { embedded: boolean }) {
  const router = useRouter()
  const { session, isSwitching, switchAccount } = useAccountState()
  const { activeAccount, accounts } = session
  const [activeTab, setActiveTab] = useState<LoginTab>(activeAccount?.provider === 'netease' ? 'netease' : 'kugou')
  const [switchingSessionKey, setSwitchingSessionKey] = useState<string | null>(null)
  const [switchError, setSwitchError] = useState<string | null>(null)
  const kugouLogin = useSmsLoginFlow('kugou')
  const neteaseLogin = useSmsLoginFlow('netease')
  const neteaseQrLogin = useNeteaseLoginFlow()
  const glassInputClass =
    'h-12 rounded-app-xl border border-app-border bg-app-panel px-4 text-sm text-app-text outline-none transition placeholder:text-app-muted focus:border-app-border-strong focus:bg-app-panel-strong'
  const glassButtonClass =
    'rounded-app-pill border-app-border bg-app-panel-strong text-app-text shadow-app-panel backdrop-blur-app-panel hover:bg-app-panel hover:text-app-text disabled:bg-app-panel disabled:text-app-muted [&_svg]:text-app-text'

  function cancelLogins() {
    kugouLogin.cancelLogin()
    neteaseLogin.cancelLogin()
    neteaseQrLogin.cancelLogin()
  }

  const handlePageHide = useEffectEvent(cancelLogins)
  useEffect(() => {
    const onPageHide = () => handlePageHide()
    window.addEventListener('pagehide', onPageHide)
    return () => window.removeEventListener('pagehide', onPageHide)
  }, [])

  async function handleSwitchSavedSession(account: AccountSummary) {
    if (isSwitching || switchingSessionKey || activeAccount?.id === account.id) return

    cancelLogins()
    setSwitchError(null)
    setSwitchingSessionKey(account.id)
    try {
      await switchAccount(account.id)
      setActiveTab(account.provider === 'netease' ? 'netease' : 'kugou')
    } catch (error) {
      setSwitchError(authErrorMessage(error, '账号切换失败，请重试。'))
    } finally {
      setSwitchingSessionKey(null)
    }
  }

  const content = (
    <div className="mx-auto flex w-full max-w-lg items-center justify-center gap-6 text-app-text">
      <div
        className={cn(
          'relative w-full overflow-hidden rounded-app-3xl border border-app-border bg-app-panel-strong p-8 text-app-text shadow-app-cover backdrop-blur-app-panel',
          accounts.length > 0 && 'pb-24',
        )}
      >
        <div className="relative">
          <div className="flex items-start justify-between gap-5">
            <div>
              <p className="text-sm text-app-muted">当前登录</p>
              <h3 className="mt-2 text-3xl font-semibold tracking-[-0.04em] text-app-text">
                {activeAccount ? `${providerLabels[activeAccount.provider]} 已登录` : '选择音乐平台登录'}
              </h3>
              {activeAccount ? (
                <p className="mt-2 text-sm text-app-muted">
                  {activeAccount.nickname ? `账号：${activeAccount.nickname}` : `用户 ID：${activeAccount.providerUserId}`}
                </p>
              ) : null}
            </div>

            {activeAccount ? (
              <span className="flex items-center gap-2 rounded-app-pill border border-emerald-200/22 bg-emerald-200/12 px-3 py-1 text-xs text-app-text">
                <CheckCircle2 className="size-4" />
                Cookie 已保存
              </span>
            ) : null}
          </div>

          <div className="mt-8 grid grid-cols-2 gap-2 rounded-app-2xl border border-app-border bg-app-panel p-1">
            {(['kugou', 'netease'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                className={cn(
                  'rounded-app-xl px-3 py-2 text-sm font-medium transition',
                  activeTab === tab
                    ? 'border border-app-border-strong bg-app-panel-strong text-app-text shadow-app-panel'
                    : 'border border-transparent text-app-muted hover:bg-app-panel-strong hover:text-app-text',
                )}
                disabled={isSwitching}
                onClick={() => {
                  if (activeTab === tab) return
                  cancelLogins()
                  setSwitchError(null)
                  setActiveTab(tab)
                }}
              >
                {providerLabels[tab]}
              </button>
            ))}
          </div>

          {activeTab === 'kugou' ? (
            <KugouLoginPanel glassButtonClass={glassButtonClass} glassInputClass={glassInputClass} login={kugouLogin} />
          ) : null}

          {activeTab === 'netease' ? (
            <NeteaseLoginPanel
              captchaLogin={neteaseLogin}
              glassButtonClass={glassButtonClass}
              glassInputClass={glassInputClass}
              isSwitching={isSwitching}
              qrLogin={neteaseQrLogin}
            />
          ) : null}

          <StatusMessages errorMessage={switchError} message={null} />

          {!embedded ? (
            <div className="mt-6 flex justify-end">
              <Button
                type="button"
                variant="ghost"
                className="rounded-app-pill text-app-muted hover:bg-app-panel hover:text-app-text"
                onClick={() => router.push('/local')}
              >
                前往音乐页
              </Button>
            </div>
          ) : null}
        </div>

        {accounts.length > 0 ? (
          <SavedAccountSwitcher
            activeAccount={activeAccount}
            accounts={accounts}
            disabled={isSwitching}
            switchingSessionKey={switchingSessionKey}
            onSwitch={(account) => void handleSwitchSavedSession(account)}
          />
        ) : null}
      </div>
    </div>
  )

  if (embedded) {
    return content
  }

  return (
    <section className="mx-auto flex min-h-full w-full max-w-6xl items-center justify-center py-10">
      {content}
    </section>
  )
}
