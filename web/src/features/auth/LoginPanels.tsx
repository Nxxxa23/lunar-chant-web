import { Loader2 } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import type { QqAuthChannel } from '@/shared/contracts'
import { cn } from '@/shared/lib/utils'
import { Button } from '@/shared/ui/button'
import { qqQrApp, qqQrChannels, type useQrLoginFlow } from './useQrLoginFlow'
import type { useSmsLoginFlow } from './useSmsLoginFlow'

type NeteaseLoginMode = 'captcha' | 'qr'

interface NeteaseLoginPanelProps {
  captchaLogin: ReturnType<typeof useSmsLoginFlow>
  glassButtonClass: string
  glassInputClass: string
  isSwitching: boolean
  qrLogin: ReturnType<typeof useQrLoginFlow>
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
    <div>
      <div className="grid grid-cols-2 gap-2 rounded-app-xl border border-app-border bg-app-panel p-1">
        {[
          { key: 'captcha' as const, label: '短信授权' },
          { key: 'qr' as const, label: '扫码授权' },
        ].map((item) => (
          <button
            key={item.key}
            type="button"
            aria-pressed={mode === item.key}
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
          <p>网易云要求确认本人账号，短信授权可能被风控拦截。</p>
          <button className="mt-2 text-xs font-medium text-app-muted hover:text-app-text" disabled={isSwitching} type="button" onClick={() => selectMode('qr')}>
            改用网易云 App 扫码授权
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
          isLoggingIn={captchaLogin.isLoggingIn}
          isSendingCode={captchaLogin.isSendingCode}
          message={captchaLogin.message}
          mobile={captchaLogin.mobile}
          providerName="网易云"
          sendButtonLabel="获取验证码"
          submitLabel="授权网易云"
          onCodeChange={captchaLogin.setCode}
          onLogin={captchaLogin.handleLogin}
          onMobileChange={captchaLogin.setMobile}
          onSendCode={() => void captchaLogin.handleSendCode()}
        />
      ) : (
        <QrLoginPanel disabled={isSwitching} glassButtonClass={glassButtonClass} qrLogin={qrLogin}
          providerName="网易云音乐" title="网易云扫码授权" imageLabel="网易云授权二维码"
          instructions="生成二维码后，用网易云音乐 App 扫码确认授权。"
          onStart={() => void qrLogin.startQrLogin({ provider: 'netease' })} />
      )}
    </div>
  )
}

export function QqLoginPanel({ isSwitching, glassButtonClass, qrLogin }: {
  isSwitching: boolean
  glassButtonClass: string
  qrLogin: ReturnType<typeof useQrLoginFlow>
}) {
  const [channel, setChannel] = useState<QqAuthChannel>('qq')
  const app = qqQrApp(channel)

  function selectChannel(next: QqAuthChannel) {
    if (next === channel || isSwitching) return
    const hasStarted = qrLogin.isLoading || Boolean(qrLogin.qrImage)
    qrLogin.cancelLogin()
    setChannel(next)
    if (hasStarted) void qrLogin.startQrLogin({ provider: 'qq', channel: next })
  }

  return (
    <div>
      <div className="grid grid-cols-2 gap-2 rounded-app-xl border border-app-border bg-app-panel p-1"
        role="group" aria-label="QQ音乐扫码方式">
        {qqQrChannels.map((option) => (
          <button key={option.key} type="button" aria-pressed={channel === option.key} disabled={isSwitching}
            className={cn('rounded-app-lg px-3 py-2 text-sm font-medium transition',
              channel === option.key ? 'bg-app-panel-strong text-app-text' : 'text-app-muted hover:bg-app-panel hover:text-app-text')}
            onClick={() => selectChannel(option.key)}>
            {option.app}扫码
          </button>
        ))}
      </div>
      <QrLoginPanel disabled={isSwitching} glassButtonClass={glassButtonClass} qrLogin={qrLogin}
        providerName="QQ音乐" title={app + '扫码授权'} imageLabel={app + '授权二维码'}
        instructions={'用' + app + '扫码登录QQ音乐。确认后，本站会保存授权，用于读取资料、会员权益、推荐、歌单和播放歌曲。'}
        onStart={() => void qrLogin.startQrLogin({ provider: 'qq', channel })} />
    </div>
  )
}

function QrLoginPanel({
  disabled,
  glassButtonClass,
  qrLogin,
  providerName,
  title,
  imageLabel,
  instructions,
  onStart,
}: {
  disabled: boolean
  glassButtonClass: string
  qrLogin: ReturnType<typeof useQrLoginFlow>
  providerName: string
  title: string
  imageLabel: string
  instructions: string
  onStart: () => void
}) {
  return (
    <div className="mt-5 rounded-app-2xl border border-app-border bg-app-panel p-3 sm:p-5 shadow-app-panel backdrop-blur-app-panel">
      <div>
        <p className="text-xs text-app-muted">{providerName}</p>
        <h4 className="mt-2 text-lg font-semibold text-app-text">{title}</h4>
      </div>

      <div className="mt-5 flex min-h-48 items-center justify-center rounded-app-2xl border border-app-border bg-app-panel-strong p-4">
        {qrLogin.qrImage ? (
          // The image is the current short-lived QR payload, already sized by the upstream renderer.
          // eslint-disable-next-line @next/next/no-img-element
          <img alt={imageLabel} className="size-40 rounded-app-xl bg-white p-2" src={qrLogin.qrImage} />
        ) : (
          <div className="text-center text-sm text-app-muted">
            <p>{instructions}</p>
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
          onClick={onStart}
        >
          {qrLogin.isLoading ? <Loader2 className="animate-spin" /> : null}
          <span className="inline-block w-24 text-center">{qrLogin.qrImage ? '刷新二维码' : '生成二维码'}</span>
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
      className="rounded-app-2xl border border-app-border bg-app-panel p-3 sm:p-5 shadow-app-panel backdrop-blur-app-panel"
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
        submitLabel="授权酷狗"
        onCodeChange={login.setCode}
        onMobileChange={login.setMobile}
        onSendCode={() => void login.handleSendCode()}
      />

      {login.verification ? (
        <div className="mt-5 rounded-app-2xl border border-app-border bg-app-panel p-4 text-sm text-app-text">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="font-medium">需要安全验证</p>
              <p className="mt-1 text-xs text-app-muted">
                完成滑块验证后，我们会重新发送验证码。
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

    </form>
  )
}

function CaptchaLoginPanel({
  busy,
  code,
  errorMessage,
  glassButtonClass,
  glassInputClass,
  isLoggingIn,
  isSendingCode,
  message,
  mobile,
  providerName,
  sendButtonLabel,
  submitLabel,
  onCodeChange,
  onLogin,
  onMobileChange,
  onSendCode,
}: {
  busy: boolean
  code: string
  errorMessage: string | null
  glassButtonClass: string
  glassInputClass: string
  isLoggingIn: boolean
  isSendingCode: boolean
  message: string | null
  mobile: string
  providerName: string
  sendButtonLabel: string
  submitLabel: string
  onCodeChange: (value: string) => void
  onLogin: (event: FormEvent<HTMLFormElement>) => void
  onMobileChange: (value: string) => void
  onSendCode: () => void
}) {
  return (
    <form
      className="mt-5 rounded-app-2xl border border-app-border bg-app-panel p-3 sm:p-5 shadow-app-panel backdrop-blur-app-panel"
      onSubmit={onLogin}
    >
      <div>
        <p className="text-xs text-app-muted">{providerName}</p>
        <h4 className="mt-2 text-lg font-semibold text-app-text">短信验证码授权</h4>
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
        <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_8.75rem]">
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
            className={`${glassButtonClass} w-full sm:w-[8.75rem]`}
            disabled={busy || mobile.length !== 11}
            aria-busy={isSendingCode}
            onClick={onSendCode}
          >
            <span className="relative">
              {isSendingCode && <Loader2 aria-hidden="true" className="absolute top-1/2 right-full mr-1.5 -translate-y-1/2 animate-spin" />}
              {sendButtonLabel}
            </span>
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
