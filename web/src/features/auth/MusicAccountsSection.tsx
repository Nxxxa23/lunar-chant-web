
'use client'

import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import { MUSIC_ACCOUNTS_ANCHOR } from '@/app/navigation'
import { notify } from '@/shared/api/notice'
import type { AccountSummary } from '@/shared/contracts'
import { importProfile } from '@/features/profile/profileStore'
import { Music2 } from 'lucide-react'
import { AppDialog } from '@/shared/ui/AppDialog'
import { CachedImage } from '@/shared/ui/CachedImage'
import { Button } from '@/shared/ui/button'
import { KugouLoginPanel, NeteaseLoginPanel, StatusMessages } from './LoginPanels'
import { authErrorMessage, providerLabels } from './loginSessionUtils'
import { useAccountState } from './useAccountState'
import { useNeteaseLoginFlow } from './useNeteaseLoginFlow'
import { useSmsLoginFlow } from './useSmsLoginFlow'
import { isQualityProvider, membershipLabels } from '@/shared/lib/playbackQuality'
import { useMusicMemberships } from './useMusicMemberships'

type Provider = 'netease' | 'kugou'
type BindingSelection = { id: number; provider: Provider; target?: AccountSummary; dismissed?: boolean }

export function MusicAccountsSection() {
  const { session, isSwitching, playerData, removeAccount, logout } = useAccountState()
  const memberships = useMusicMemberships()
  const dataReady = playerData !== null
  const sectionRef = useRef<HTMLElement>(null)
  const bindingSequence = useRef(0)
  const [selection, setSelection] = useState<BindingSelection | null>(null)
  const [source, setSource] = useState<AccountSummary | null>(null)
  const [unlink, setUnlink] = useState<{ account: AccountSummary; revision: number } | null>(null)
  const [pending, setPending] = useState(false)
  const disabled = pending || isSwitching
  const selected = session.accounts.find((item) => item.provider === selection?.provider)
  const bindingChanged = selection && (selected?.id !== selection.target?.id || selected?.credentialVersion !== selection.target?.credentialVersion)
  const bindingResult = selection && selected && bindingChanged
    ? providerLabels[selection.provider] + (selection.target ? '重新授权成功。' : '绑定成功。') : null
  const providers = session.accounts.some((item) => item.provider === 'qq')
    ? ['netease', 'kugou', 'qq'] as const : ['netease', 'kugou'] as const

  useEffect(() => {
    if (!isSwitching && window.location.hash === `#${MUSIC_ACCOUNTS_ANCHOR}`) {
      sectionRef.current?.scrollIntoView({ block: 'start' })
    }
  }, [dataReady, isSwitching])

  if (!session.user) return null
  const site = { accountId: session.user.id, revision: session.revision }

  async function run(operation: () => Promise<void>, fallback: string) {
    if (disabled) return
    setPending(true)
    setSelection(null)
    setUnlink(null)
    try {
      await operation()
    } catch (error) {
      notify({ message: authErrorMessage(error, fallback), tone: 'error' })
    } finally {
      setPending(false)
    }
  }

  return (
    <section ref={sectionRef} id={MUSIC_ACCOUNTS_ANCHOR} aria-labelledby="music-accounts-title" tabIndex={-1}
      className="scroll-mt-5 rounded-app-2xl border border-app-border bg-app-panel/40 p-4 sm:p-7">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h3 id="music-accounts-title" className="text-2xl font-semibold tracking-[-0.04em]">账号与音乐平台</h3>
          <p className="mt-2 truncate text-sm text-app-muted">{session.user.username}</p>
        </div>
        <Button className="rounded-app-pill" disabled={disabled} variant="subtle"
          onClick={() => void run(logout, '退出失败，请重试。')}>退出LunarChant</Button>
      </div>

      <div className="mt-5 grid gap-3">
        {providers.map((provider) => {
          const account = session.accounts.find((item) => item.provider === provider)
          const name = providerLabels[provider]
          const label = account ? name + ' · ' + (account.nickname || account.providerUserId) : name
          const membership = isQualityProvider(provider) ? memberships[provider] : undefined
          const membershipLabel = membership ? membershipLabels[membership.tier] :
            provider === 'qq' ? account?.vip ? 'VIP会员' : '普通用户' :
              account?.authorizationStatus === 'AUTHORIZED' ? '正在查询会员等级' : '暂无法确认会员等级'
          return (
            <article aria-label={label} key={provider}
              className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-app-xl border border-app-border bg-app-panel p-4 sm:p-5">
              <div className="flex min-w-0 flex-1 basis-48 items-center gap-3">
                <span className="relative grid size-11 shrink-0 place-items-center overflow-hidden rounded-full bg-app-panel-strong text-app-muted">
                  <Music2 className="size-5" />
                  <CachedImage src={account?.avatarUrl} alt="" imageSize={96} className="absolute inset-0 size-full object-cover" />
                </span>
                <div className="min-w-0">
                  <h4 className="truncate font-medium">{label}</h4>
                  <p className="mt-1 text-sm text-app-muted">
                    {account ? <>{membershipLabel} · {account.authorizationStatus === 'AUTHORIZED' ? '授权可用' : '需要重新授权'}</> : '未绑定'}
                  </p>
                  {membership?.error && <p role="alert" className="mt-1 break-words text-xs text-app-muted">{membership.error}</p>}
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                {account?.authorizationStatus === 'AUTHORIZED' ? <Button disabled={disabled} variant="ghost" className="rounded-app-pill"
                  onClick={() => setSource(account)}>导入资料</Button> : null}
                {provider !== 'qq' ? <Button disabled={disabled} variant="subtle" className="rounded-app-pill" aria-haspopup="dialog"
                  onClick={() => setSelection({ id: ++bindingSequence.current, provider, target: account })}>{account ? '重新授权' : '绑定' + name}</Button> : null}
                {account ? <Button disabled={disabled} variant="ghost" className="rounded-app-pill"
                  onClick={() => setUnlink({ account, revision: session.bindingRevision })}>解绑</Button> : null}
              </div>
            </article>
          )
        })}
      </div>
      {selection ? (
        <BindingDialog key={selection.id} selection={selection} open={!bindingChanged && !selection.dismissed}
          onClose={() => setSelection({ ...selection, dismissed: true })}
          onExited={() => {
            setSelection(null)
            if (bindingResult) notify({ message: bindingResult })
          }} />
      ) : null}
      {source && session.accounts.some((item) => item.id === source.id && item.credentialVersion === source.credentialVersion && item.authorizationStatus === 'AUTHORIZED') ? (
        <ImportIdentity source={source} onClose={() => setSource(null)}
          onSave={(nickname, avatar) => importProfile(site, { provider: source.provider, nickname, avatar })} />
      ) : null}
      {unlink && unlink.revision === session.bindingRevision ? (
        <AppDialog title="解绑音乐账号" onClose={() => setUnlink(null)} footer={<>
          <Button className="rounded-app-pill" variant="ghost" onClick={() => setUnlink(null)}>取消</Button>
          <Button className="rounded-app-pill" onClick={() => void run(() => removeAccount(unlink.account.id), '解绑失败，请重试。')}>确认解绑</Button>
        </>}>
          <p className="break-words">确定解绑{providerLabels[unlink.account.provider]}账号「{unlink.account.nickname || unlink.account.providerUserId}」吗？</p>
          <p className="mt-3 text-sm leading-6 text-app-muted">解绑后，所有设备都将停止使用这份授权。本站资料、已导入的歌单、喜欢和听歌记录都会保留。</p>
        </AppDialog>
      ) : null}
    </section>
  )
}

function BindingDialog({ selection, open, onClose, onExited }: {
  selection: BindingSelection
  open: boolean
  onClose: () => void
  onExited: () => void
}) {
  const { isSwitching } = useAccountState()
  const targetId = selection.target?.id
  const sms = useSmsLoginFlow(selection.provider, targetId)
  const qr = useNeteaseLoginFlow(targetId)
  const { cancelAttempt: cancelSms } = sms
  const { cancelAttempt: cancelQr } = qr
  const glassInputClass = 'h-12 rounded-app-xl border border-app-border bg-app-panel px-4 text-sm text-app-text'
  const glassButtonClass = 'rounded-app-pill border-app-border bg-app-panel-strong text-app-text hover:bg-app-panel'
  const cancelOnPageHide = useEffectEvent(() => {
    sms.cancelLogin()
    qr.cancelLogin()
  })

  useLayoutEffect(() => {
    if (!open) {
      cancelSms()
      cancelQr()
    }
  }, [open, cancelSms, cancelQr])

  useEffect(() => {
    const onPageHide = () => cancelOnPageHide()
    window.addEventListener('pagehide', onPageHide)
    return () => window.removeEventListener('pagehide', onPageHide)
  }, [])

  const title = selection.target
    ? '重新授权 ' + (selection.target.nickname || selection.target.providerUserId)
    : '绑定' + providerLabels[selection.provider]
  return (
    <AppDialog title={title} open={open} suspended={sms.isCaptchaOpen} onClose={onClose} onExited={onExited}
      className={sms.isCaptchaOpen ? 'max-w-lg' : 'app-dialog-motion max-w-lg'}>
      {selection.provider === 'netease'
        ? <NeteaseLoginPanel captchaLogin={sms} qrLogin={qr} isSwitching={isSwitching}
          glassButtonClass={glassButtonClass} glassInputClass={glassInputClass} />
        : <KugouLoginPanel login={sms} glassButtonClass={glassButtonClass} glassInputClass={glassInputClass} />}
    </AppDialog>
  )
}

function ImportIdentity({ source, onClose, onSave }: {
  source: AccountSummary
  onClose: () => void
  onSave: (nickname: boolean, avatar: boolean) => Promise<void>
}) {
  const [nickname, setNickname] = useState(Boolean(source.nickname))
  const [avatar, setAvatar] = useState(Boolean(source.avatarUrl))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function save() {
    if (busy) return
    setBusy(true)
    try {
      await onSave(nickname, avatar)
      onClose()
    } catch (reason) {
      setError(authErrorMessage(reason, '资料导入失败，请重试。'))
      setBusy(false)
    }
  }
  return (
    <AppDialog title={'从' + providerLabels[source.provider] + '导入资料'} onClose={onClose} busy={busy} footer={<>
      <Button className="rounded-full" variant="ghost" disabled={busy} onClick={onClose}>取消</Button>
      <Button className="rounded-full" disabled={busy || (!avatar && !nickname)} onClick={() => void save()}>确认导入</Button>
    </>}>
      <p className="mb-4 text-sm text-app-muted">勾选的内容将替换本站资料，登录用户名保持不变。</p>
      <label className="flex min-h-12 items-center gap-3"><input type="checkbox" disabled={busy || !source.nickname} checked={nickname} onChange={(event) => setNickname(event.target.checked)} />
        昵称<span className="min-w-0 flex-1 truncate text-app-muted">{source.nickname || '暂无昵称'}</span>
      </label>
      <label className="flex min-h-12 items-center gap-3"><input type="checkbox" disabled={busy || !source.avatarUrl} checked={avatar} onChange={(event) => setAvatar(event.target.checked)} />
        头像{source.avatarUrl ? <CachedImage className="size-10 rounded-full object-cover" alt="" src={source.avatarUrl} /> : <span className="text-app-muted">暂无头像</span>}
      </label>
      <StatusMessages errorMessage={error} message={null} />
    </AppDialog>
  )
}
