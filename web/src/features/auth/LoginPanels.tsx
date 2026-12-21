import { Loader2, UserRound } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { cn } from '@/shared/lib/utils'
import type { AccountSummary } from '@/shared/contracts'
import { CachedImage } from '@/shared/ui/CachedImage'
import { Button } from '@/shared/ui/button'
import { providerLabels } from './loginSessionUtils'
import type { useNeteaseLoginFlow } from './useNeteaseLoginFlow'
import type { useSmsLoginFlow } from './useSmsLoginFlow'

type NeteaseLoginMode = 'captcha' | 'qr'

interface NeteaseLoginPanelProps {
  captchaLogin: ReturnType<typeof useSmsLoginFlow>
  glassButtonClass: string
  glassInputClass: string
  isSwitching: boolean
  qrLogin: ReturnType<typeof useNeteaseLoginFlow>
}

export function NeteaseLoginPanel({ captchaLogin, glassButtonClass, glassInputClass, isSwitching, qrLogin }: NeteaseLoginPanelProps) {
  const [mode, setMode] = useState<NeteaseLoginMode>('captcha')
  const shouldSuggestQr = Boolean(captchaLogin.errorMessage?.includes('本人账号') || captchaLogin.errorMessage?.includes('风控'))

  function selectMode(next: NeteaseLoginMode) {
    if (mode === next || isSwitching) return
    if (mode === 'qr') qrLogin.cancelLogin()
    else captchaLogin.cancelLogin(shouldSuggestQr)
    setMode(next)
  }

  return (
    <div className="mt-5">
      <div className="grid grid-cols-2 gap-2 rounded-app-xl border border-app-border bg-app-panel p-1">
        {[
          { key: 'captcha' as const, label: '短信登录' },
          { key: 'qr' as const, label: '扫码登录' },
        ].map((item) => (
          <button
            key={item.key}
            type="button"
            className={cn(
              'rounded-app-lg px-3 py-2 text-sm font-medium transition',
              mode === item.key ? 'bg-app-panel-strong text-app-text' : 'text-app-muted hover:bg-app-panel hover:text-app-text',
            )}
            disabled={isSwitching}
            onClick={() => selectMode(item.key)}
          >
            {item.label}
          </button>
        ))}
      </div>

      {shouldSuggestQr ? (
        <div className="mt-4 rounded-app-xl border border-app-warning-border bg-app-warning-soft px-4 py-3 text-sm text-app-text">
          <p>网易云要求确认本人账号，短信登录可能被风控拦截。</p>
          <button className="mt-2 text-xs font-medium text-app-muted hover:text-app-text" disabled={isSwitching} type="button" onClick={() => selectMode('qr')}>
            改用网易云 App 扫码登录
          </button>
        </div>
      ) : null}

      {mode === 'captcha' ? (
        <CaptchaLoginPanel
          busy={captchaLogin.busy}
          code={captchaLogin.code}
          errorMessage={captchaLogin.errorMessage}
          glassButtonClass={glassButtonClass}
          glassInputClass={glassInputClass}
          isLoggedIn={captchaLogin.isLoggedIn}
          isLoggingIn={captchaLogin.isLoggingIn}
          isSendingCode={captchaLogin.isSendingCode}
          message={captchaLogin.message}
          mobile={captchaLogin.mobile}
          providerName="网易云"
          sendButtonLabel="获取验证码"
          submitLabel="登录网易云"
          onCodeChange={captchaLogin.setCode}
          onLogin={captchaLogin.handleLogin}
          onLogout={captchaLogin.handleLogout}
          onMobileChange={captchaLogin.setMobile}
          onSendCode={() => void captchaLogin.handleSendCode()}
        />
      ) : (
        <NeteaseQrLoginPanel disabled={isSwitching} glassButtonClass={glassButtonClass} qrLogin={qrLogin} />
      )}
    </div>
  )
}

function NeteaseQrLoginPanel({
  disabled,
  glassButtonClass,
  qrLogin,
}: {
  disabled: boolean
  glassButtonClass: string
  qrLogin: ReturnType<typeof useNeteaseLoginFlow>
}) {
  return (
    <div className="mt-5 rounded-app-2xl border border-app-border bg-app-panel p-5 shadow-app-panel backdrop-blur-app-panel">
      <div>
        <p className="text-xs text-app-muted">网易云音乐</p>
        <h4 className="mt-2 text-lg font-semibold text-app-text">{qrLogin.isNeteaseLoggedIn ? '已登录网易云' : '网易云 App 扫码登录'}</h4>
      </div>

      <div className="mt-5 flex min-h-48 items-center justify-center rounded-app-2xl border border-app-border bg-app-panel-strong p-4">
        {qrLogin.qrImage ? (
          // The image is the current short-lived QR payload, already sized by the upstream renderer.
          // eslint-disable-next-line @next/next/no-img-element
          <img alt="网易云登录二维码" className="size-40 rounded-app-xl bg-white p-2" src={qrLogin.qrImage} />
        ) : (
          <div className="text-center text-sm text-app-muted">
            <p>生成二维码后，用网易云音乐 App 扫码确认登录。</p>
          </div>
        )}
      </div>

      <StatusMessages errorMessage={qrLogin.errorMessage} message={qrLogin.message} />

      <div className="mt-6 flex justify-between gap-3">
        <Button
          type="button"
          size="lg"
          className={`${glassButtonClass} flex-1`}
          disabled={disabled || qrLogin.isLoading}
          onClick={() => void qrLogin.startNeteaseQrLogin()}
        >
          {qrLogin.isLoading ? <Loader2 className="animate-spin" /> : null}
          <span className="inline-block w-24 text-center">{qrLogin.qrImage ? '刷新二维码' : '生成二维码'}</span>
        </Button>
        <Button
          type="button"
          variant="ghost"
          className="rounded-app-pill text-app-muted hover:bg-app-panel hover:text-app-text"
          disabled={disabled}
          onClick={() => void qrLogin.handleLogout()}
        >
          删除当前账号记录
        </Button>
      </div>
    </div>
  )
}

export function KugouLoginPanel({
  glassButtonClass,
  glassInputClass,
  login,
}: {
  glassButtonClass: string
  glassInputClass: string
  login: ReturnType<typeof useSmsLoginFlow>
}) {
  return (
    <form
      className="mt-5 rounded-app-2xl border border-app-border bg-app-panel p-5 shadow-app-panel backdrop-blur-app-panel"
      onSubmit={login.handleLogin}
    >
      <div>
        <p className="text-xs text-app-muted">酷狗音乐</p>
        <h4 className="mt-2 text-lg font-semibold text-app-text">{login.statusLabel}</h4>
      </div>

      <CaptchaFields
        busy={login.busy}
        code={login.code}
        glassButtonClass={glassButtonClass}
        glassInputClass={glassInputClass}
        isLoggingIn={login.isLoggingIn}
        isSendingCode={login.isSendingCode || login.isVerifying}
        mobile={login.mobile}
        sendButtonLabel="获取验证码"
        submitLabel="登录酷狗"
        onCodeChange={login.setCode}
        onMobileChange={login.setMobile}
        onSendCode={() => void login.handleSendCode()}
      />

      {login.verification ? (
        <div className="mt-5 rounded-app-2xl border border-app-border bg-app-panel p-4 text-sm text-app-text">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="font-medium">需要安全验证</p>
              <p className="mt-1 text-xs text-app-muted">
                vType: {login.verification.vType} / txAppId:{' '}
                {login.verification.txAppId ? '已获取' : '未获取'}
              </p>
            </div>
            <Button
              type="button"
              size="lg"
              className={`${glassButtonClass} w-28`}
              disabled={login.busy || !login.verification.txAppId || login.verification.vType !== 23}
              onClick={() => void login.handleStartTencentCaptcha()}
            >
              {login.isVerifying ? <Loader2 className="animate-spin" /> : null}
              <span className="inline-block w-14 text-center">打开滑块</span>
            </Button>
          </div>
        </div>
      ) : null}

      <StatusMessages errorMessage={login.errorMessage} message={login.message} />

      <div className="mt-6 flex justify-end">
        <Button
          type="button"
          variant="ghost"
          className="rounded-app-pill text-app-muted hover:bg-app-panel hover:text-app-text"
          disabled={login.busy}
          onClick={login.handleLogout}
        >
          删除当前账号记录
        </Button>
      </div>
    </form>
  )
}

function CaptchaLoginPanel({
  busy,
  code,
  errorMessage,
  glassButtonClass,
  glassInputClass,
  isLoggedIn,
  isLoggingIn,
  isSendingCode,
  message,
  mobile,
  providerName,
  sendButtonLabel,
  submitLabel,
  onCodeChange,
  onLogin,
  onLogout,
  onMobileChange,
  onSendCode,
}: {
  busy: boolean
  code: string
  errorMessage: string | null
  glassButtonClass: string
  glassInputClass: string
  isLoggedIn: boolean
  isLoggingIn: boolean
  isSendingCode: boolean
  message: string | null
  mobile: string
  providerName: string
  sendButtonLabel: string
  submitLabel: string
  onCodeChange: (value: string) => void
  onLogin: (event: FormEvent<HTMLFormElement>) => void
  onLogout: () => void
  onMobileChange: (value: string) => void
  onSendCode: () => void
}) {
  return (
    <form
      className="mt-5 rounded-app-2xl border border-app-border bg-app-panel p-5 shadow-app-panel backdrop-blur-app-panel"
      onSubmit={onLogin}
    >
      <div>
        <p className="text-xs text-app-muted">{providerName}</p>
        <h4 className="mt-2 text-lg font-semibold text-app-text">{isLoggedIn ? `已登录${providerName}` : '短信验证码登录'}</h4>
      </div>

      <CaptchaFields
        busy={busy}
        code={code}
        glassButtonClass={glassButtonClass}
        glassInputClass={glassInputClass}
        isLoggingIn={isLoggingIn}
        isSendingCode={isSendingCode}
        mobile={mobile}
        sendButtonLabel={sendButtonLabel}
        submitLabel={submitLabel}
        onCodeChange={onCodeChange}
        onMobileChange={onMobileChange}
        onSendCode={onSendCode}
      />

      <StatusMessages errorMessage={errorMessage} message={message} />

      <div className="mt-6 flex justify-end">
        <Button
          type="button"
          variant="ghost"
          className="rounded-app-pill text-app-muted hover:bg-app-panel hover:text-app-text"
          disabled={busy}
          onClick={onLogout}
        >
          删除当前账号记录
        </Button>
      </div>
    </form>
  )
}

function CaptchaFields({
  busy,
  code,
  glassButtonClass,
  glassInputClass,
  isLoggingIn,
  isSendingCode,
  mobile,
  sendButtonLabel,
  submitLabel,
  onCodeChange,
  onMobileChange,
  onSendCode,
}: {
  busy: boolean
  code: string
  glassButtonClass: string
  glassInputClass: string
  isLoggingIn: boolean
  isSendingCode: boolean
  mobile: string
  sendButtonLabel: string
  submitLabel: string
  onCodeChange: (value: string) => void
  onMobileChange: (value: string) => void
  onSendCode: () => void
}) {
  return (
    <>
      <label className="mt-5 block">
        <span className="text-xs text-app-muted">手机号</span>
        <div className="mt-2 grid grid-cols-[minmax(0,1fr)_8.75rem] gap-3">
          <input
            className={`${glassInputClass} min-w-0`}
            inputMode="tel"
            maxLength={11}
            placeholder="请输入绑定手机号"
            readOnly={busy}
            value={mobile}
            onChange={(event) => onMobileChange(event.target.value.replace(/\D/g, ''))}
          />
          <Button
            type="button"
            size="lg"
            className={`${glassButtonClass} w-[8.75rem]`}
            disabled={busy || mobile.length !== 11}
            onClick={onSendCode}
          >
            {isSendingCode ? <Loader2 className="animate-spin" /> : null}
            <span className="inline-block w-[4.5rem] text-center">{sendButtonLabel}</span>
          </Button>
        </div>
      </label>

      <label className="mt-5 block">
        <span className="text-xs text-app-muted">短信验证码</span>
        <input
          className={`${glassInputClass} mt-2 w-full`}
          inputMode="numeric"
          maxLength={8}
          placeholder="请输入短信验证码"
          readOnly={busy}
          value={code}
          onChange={(event) => onCodeChange(event.target.value.replace(/\D/g, ''))}
        />
      </label>

      <Button
        type="submit"
        size="lg"
        className={`${glassButtonClass} mt-6 w-full`}
        disabled={busy || mobile.length !== 11 || code.length < 4}
      >
        {isLoggingIn ? <Loader2 className="animate-spin" /> : null}
        <span className="inline-block w-20 text-center">{submitLabel}</span>
      </Button>
    </>
  )
}

export function SavedAccountSwitcher({
  activeAccount,
  accounts,
  disabled,
  switchingSessionKey,
  onSwitch,
}: {
  activeAccount: AccountSummary | null
  accounts: AccountSummary[]
  disabled: boolean
  switchingSessionKey: string | null
  onSwitch: (account: AccountSummary) => void
}) {
  return (
    <div className="absolute bottom-5 right-5 flex items-center gap-2 rounded-app-pill border border-app-border bg-app-panel-strong px-2.5 py-2 shadow-[0_16px_36px_rgba(0,0,0,0.28)] backdrop-blur-app-panel">
      {accounts.map((account) => {
        const isCurrent = activeAccount?.id === account.id
        const isSwitching = switchingSessionKey === account.id
        const label = `${providerLabels[account.provider]} - ${account.nickname || account.providerUserId}`

        return (
          <button
            key={account.id}
            type="button"
            title={label}
            aria-label={label}
            aria-pressed={isCurrent}
            className={cn(
              'relative flex size-10 items-center justify-center overflow-hidden rounded-full border text-sm font-semibold transition',
              isCurrent
                ? 'border-app-border-strong bg-app-panel-strong text-app-text shadow-app-panel'
                : 'border-app-border bg-app-panel text-app-text/72 hover:border-app-border-strong hover:bg-app-panel-strong hover:text-app-text',
              isSwitching && 'cursor-wait opacity-70',
            )}
            disabled={disabled || Boolean(switchingSessionKey)}
            onClick={() => onSwitch(account)}
          >
            {account.avatarUrl ? (
              <CachedImage alt="" className="size-full object-cover" imageSize={96} src={account.avatarUrl} />
            ) : account.nickname || account.providerUserId ? (
              <span>{(account.nickname?.trim() || providerLabels[account.provider]).slice(0, 1)}</span>
            ) : (
              <UserRound className="size-4" />
            )}
          </button>
        )
      })}
    </div>
  )
}

export function StatusMessages({ errorMessage, message }: { errorMessage: string | null; message: string | null }) {
  return (
    <>
      {message ? (
        <p role="status" className="mt-4 rounded-app-xl border border-app-border bg-app-panel px-4 py-3 text-sm text-app-text">
          {message}
        </p>
      ) : null}
      {errorMessage ? (
        <p role="alert" className="mt-4 rounded-app-xl border border-app-danger-border bg-app-danger-soft px-4 py-3 text-sm text-app-text">
          {errorMessage}
        </p>
      ) : null}
    </>
  )
}
