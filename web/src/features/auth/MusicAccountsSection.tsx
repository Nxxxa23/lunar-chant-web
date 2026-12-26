
'use client'

import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { MUSIC_ACCOUNTS_ANCHOR } from '@/app/navigation'
import type { AccountSummary } from '@/shared/contracts'
import { Button } from '@/shared/ui/button'
import { KugouLoginPanel, NeteaseLoginPanel, StatusMessages } from './LoginPanels'
import { authErrorMessage, providerLabels } from './loginSessionUtils'
import { useAccountState } from './useAccountState'
import { useNeteaseLoginFlow } from './useNeteaseLoginFlow'
import { useSmsLoginFlow } from './useSmsLoginFlow'

type Provider = 'netease' | 'kugou'
type BindingSelection = { provider: Provider; target?: AccountSummary }

export function MusicAccountsSection() {
  const { session, isSwitching, playerData, switchAccount, removeAccount, logout } = useAccountState()
  const activeAccountId = session.activeAccount?.id
  const dataReady = playerData !== null
  const sectionRef = useRef<HTMLElement>(null)
  const lastAccountId = useRef(activeAccountId)
  const [selection, setSelection] = useState<BindingSelection | null>(null)
  const [pending, setPending] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const disabled = pending || isSwitching
  const selected = selection?.target ? session.accounts.find((item) => item.id === selection.target?.id) : undefined
  const showBinding = selection && (!selection.target || selected)

  useEffect(() => {
    if (isSwitching) return
    // 切换账号会恢复新账号的页面滚动位置，操作完成后把管理区带回视口。
    if (lastAccountId.current !== activeAccountId || window.location.hash === `#${MUSIC_ACCOUNTS_ANCHOR}`) {
      sectionRef.current?.scrollIntoView({ block: 'start' })
    }
    if (!activeAccountId || dataReady) lastAccountId.current = activeAccountId
  }, [activeAccountId, dataReady, isSwitching])

  if (!session.user) return null

  async function run(operation: () => Promise<void>, fallback: string) {
    if (disabled) return
    setPending(true)
    setSelection(null)
    setErrorMessage(null)
    try {
      await operation()
    } catch (error) {
      setErrorMessage(authErrorMessage(error, fallback))
    } finally {
      setPending(false)
    }
  }

  return (
    <section ref={sectionRef} id={MUSIC_ACCOUNTS_ANCHOR} aria-labelledby="music-accounts-title" tabIndex={-1}
      className="scroll-mt-5 rounded-app-2xl border border-app-border bg-app-panel/40 p-5 sm:p-7">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h3 id="music-accounts-title" className="text-2xl font-semibold tracking-[-0.04em]">账号与音乐平台</h3>
          <p className="mt-2 text-sm text-app-muted">{session.user.username}</p>
        </div>
        <Button className="rounded-app-pill" disabled={disabled} variant="subtle"
          onClick={() => void run(logout, '退出失败，请重试。')}>退出LunarChant</Button>
      </div>

      <StatusMessages errorMessage={errorMessage} message={null} />
      <div className="mt-5 flex flex-col gap-3">
        {session.accounts.length === 0 ? <p className="text-sm text-app-muted">还没有绑定音乐账号。</p> : null}
        {session.accounts.map((account) => {
          const current = account.id === session.activeAccount?.id
          const authorized = account.authorizationStatus === 'AUTHORIZED'
          const provider = account.provider
          return (
            <article aria-label={`${providerLabels[provider]} · ${account.nickname || account.providerUserId}`}
              className="flex flex-wrap items-center justify-between gap-4 rounded-app-xl border border-app-border bg-app-panel p-5" key={account.id}>
              <div>
                <h4 className="font-medium">{providerLabels[provider]} · {account.nickname || account.providerUserId}</h4>
                <p className="mt-1 text-sm text-app-muted">
                  {current ? '当前启用 · ' : ''}{authorized ? '授权可用' : '需要重新授权'}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {!current ? <Button disabled={disabled || !authorized} variant="subtle"
                  onClick={() => void run(() => switchAccount(account.id), '账号切换失败，请重试。')}>设为当前</Button> : null}
                {provider !== 'qq' ? <Button disabled={disabled} variant="subtle"
                  onClick={() => setSelection({ provider, target: account })}>重新授权</Button> : null}
                <Button disabled={disabled} variant="ghost"
                  onClick={() => void run(() => removeAccount(account.id), '解绑失败，请重试。')}>解绑</Button>
              </div>
            </article>
          )
        })}
      </div>

      <div className="mt-5 flex flex-wrap gap-2">
        <Button variant="subtle" disabled={disabled} onClick={() => setSelection({ provider: 'netease' })}>绑定网易云</Button>
        <Button variant="subtle" disabled={disabled} onClick={() => setSelection({ provider: 'kugou' })}>绑定酷狗</Button>
      </div>
      {session.accounts.length >= 8 ? <p className="mt-3 text-sm text-app-muted">已绑定8个账号，添加新账号前请先解绑一个。</p> : null}
      {showBinding ? (
        <BindingPanel key={selection.target?.id ?? selection.provider} selection={selection}
          onClose={() => setSelection(null)} />
      ) : null}
    </section>
  )
}

function BindingPanel({ selection, onClose }: { selection: BindingSelection; onClose: () => void }) {
  const { isSwitching } = useAccountState()
  const targetId = selection.target?.id
  const sms = useSmsLoginFlow(selection.provider, targetId)
  const qr = useNeteaseLoginFlow(targetId)
  const glassInputClass = 'h-12 rounded-app-xl border border-app-border bg-app-panel px-4 text-sm text-app-text'
  const glassButtonClass = 'rounded-app-pill border-app-border bg-app-panel-strong text-app-text hover:bg-app-panel'
  const cancel = useEffectEvent(() => {
    sms.cancelLogin()
    qr.cancelLogin()
  })

  useEffect(() => {
    const onPageHide = () => cancel()
    window.addEventListener('pagehide', onPageHide)
    return () => window.removeEventListener('pagehide', onPageHide)
  }, [])

  return (
    <section className="mt-6 max-w-lg rounded-app-2xl border border-app-border bg-app-panel-strong p-6">
      <div className="flex items-center justify-between gap-4">
        <h4 className="text-lg font-semibold">{selection.target
          ? `重新授权 ${selection.target.nickname || selection.target.providerUserId}`
          : `绑定${providerLabels[selection.provider]}`}</h4>
        <Button variant="ghost" onClick={onClose}>关闭</Button>
      </div>
      {selection.provider === 'netease'
        ? <NeteaseLoginPanel captchaLogin={sms} qrLogin={qr} isSwitching={isSwitching}
          glassButtonClass={glassButtonClass} glassInputClass={glassInputClass} />
        : <KugouLoginPanel login={sms} glassButtonClass={glassButtonClass} glassInputClass={glassInputClass} />}
    </section>
  )
}
