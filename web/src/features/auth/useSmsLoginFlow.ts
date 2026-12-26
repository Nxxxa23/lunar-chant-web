import { useState, type FormEvent } from 'react'
import { flushSync } from 'react-dom'
import { ApiError } from '@/shared/api/browser'
import type { AuthAttempt } from '@/shared/contracts'
import { submitChallenge, verifyAuth } from './authApi'
import { authErrorMessage, providerLabels } from './loginSessionUtils'
import { openTencentCaptcha } from './tencentCaptcha'
import { useAccountState } from './useAccountState'
import { startLogin, useLoginAttempt } from './useLoginAttempt'

type Provider = 'kugou' | 'netease'
type LoginStatus = 'idle' | 'sendingCode' | 'needVerify' | 'verifying' | 'codeSent' | 'loggingIn' | 'confirmed'

const labels: Record<LoginStatus, string> = {
  idle: '短信验证码授权',
  sendingCode: '正在发送验证码',
  needVerify: '等待安全验证',
  verifying: '正在安全验证',
  codeSent: '验证码已发送',
  loggingIn: '正在授权',
  confirmed: '授权成功',
}

export function useSmsLoginFlow(provider: Provider, targetAccountId?: string) {
  const { isSwitching, acceptLogin, refreshAccount } = useAccountState()
  const attempt = useLoginAttempt()
  const [mobile, setMobileValue] = useState('')
  const [code, setCode] = useState('')
  const [status, setStatus] = useState<Exclude<LoginStatus, 'confirmed'>>('idle')
  const [isCaptchaOpen, setIsCaptchaOpen] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [verification, setVerification] = useState<{ vType: number; txAppId: string } | null>(null)
  const busy = isSwitching || status === 'sendingCode' || status === 'loggingIn' || status === 'verifying'
  const name = providerLabels[provider]

  function clearFeedback() {
    setMessage(null)
    setErrorMessage(null)
  }

  function cancelLogin(keepError = false) {
    attempt.cancel()
    setIsCaptchaOpen(false)
    setStatus('idle')
    setVerification(null)
    setMessage(null)
    if (!keepError) setErrorMessage(null)
  }

  function setMobile(value: string) {
    if (value === mobile) return
    cancelLogin()
    setMobileValue(value)
    setCode('')
  }

  function restoreAfterLostAttempt(error: unknown) {
    if (!(error instanceof ApiError) || error.code !== 'RESOURCE_NOT_FOUND') return false
    cancelLogin()
    setCode('')
    setErrorMessage('短信授权已失效，请重新获取验证码。')
    return true
  }

  function applyAttempt(next: AuthAttempt) {
    if (next.status === 'sms_sent') {
      setVerification(null)
      setStatus('codeSent')
      setMessage(provider === 'kugou' ? '验证码已发送，请查看手机短信。' : '网易云验证码已发送。')
      return
    }
    if (next.status === 'challenge_required' && provider === 'kugou') {
      const vType = next.challenge?.vType
      const txAppId = next.challenge?.txAppId
      setStatus('needVerify')
      setMessage('酷狗要求先完成安全验证。')
      if (typeof vType === 'number' && typeof txAppId === 'string') {
        setVerification({ vType, txAppId })
        if (vType !== 23) setErrorMessage(`当前暂只支持腾讯滑块验证，酷狗返回的验证类型是 vType=${vType}。`)
      } else {
        setVerification(null)
        setErrorMessage('缺少腾讯验证码 appId，请重新发送验证码。')
      }
      return
    }
    if (next.status === 'confirmed' && next.session) {
      attempt.finish()
      cancelLogin()
      setCode('')
      setMessage(targetAccountId ? `${name}重新授权成功。` : `${name}绑定成功。`)
      acceptLogin(next.session)
      return
    }

    cancelLogin()
    setErrorMessage(next.status === 'expired' ? '授权尝试已过期，请重新获取验证码。' : `${name}授权失败，请重新获取验证码。`)
  }

  async function handleSendCode() {
    if (busy || mobile.length !== 11) return
    const run = attempt.begin()
    setVerification(null)
    setStatus('sendingCode')
    clearFeedback()
    try {
      const next = await startLogin(run, { provider, flow: 'sms', phone: mobile, targetAccountId })
      if (next && !run.controller.signal.aborted) applyAttempt(next)
    } catch (error) {
      if (run.controller.signal.aborted) return
      setStatus('idle')
      setErrorMessage(authErrorMessage(error, '验证码发送失败，请稍后重试。', '发送' + name + '短信验证码'))
    }
  }

  async function handleStartTencentCaptcha() {
    const run = attempt.runRef.current
    const id = run?.id
    if (busy || !run || !id || verification?.vType !== 23 || !verification.txAppId) return
    const { signal } = run.controller
    setStatus('verifying')
    clearFeedback()
    try {
      const result = await openTencentCaptcha(verification.txAppId, signal, () => {
        // The SDK adds its challenge to the document body before focusing it.
        flushSync(() => setIsCaptchaOpen(true))
      }).finally(() => {
        if (!signal.aborted) setIsCaptchaOpen(false)
      })
      if (signal.aborted) return
      setMessage('安全验证已通过，正在重新发送短信验证码...')
      const next = await submitChallenge(id, result)
      if (!signal.aborted) applyAttempt(next)
    } catch (error) {
      if (signal.aborted) return
      if (restoreAfterLostAttempt(error)) return
      setMessage(null)
      setStatus('needVerify')
      setErrorMessage(authErrorMessage(error, '安全验证失败，请重新尝试。', '提交酷狗安全验证'))
    }
  }

  async function handleLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || mobile.length !== 11 || code.length < 4) return
    clearFeedback()
    const run = attempt.runRef.current
    if (!run?.id || status !== 'codeSent') {
      setErrorMessage('请先获取短信验证码。')
      return
    }

    setStatus('loggingIn')
    try {
      const next = await verifyAuth(run.id, code)
      if (!run.controller.signal.aborted) applyAttempt(next)
    } catch (error) {
      if (run.controller.signal.aborted) return
      void refreshAccount().catch(() => {})
      if (restoreAfterLostAttempt(error)) return
      setStatus('codeSent')
      setErrorMessage(authErrorMessage(error, name + '短信授权失败，请重试。', name + '短信授权'))
    }
  }

  return {
    busy, cancelAttempt: attempt.cancel, cancelLogin, code, errorMessage, handleLogin, handleSendCode, handleStartTencentCaptcha,
    isCaptchaOpen,
    isLoggingIn: status === 'loggingIn', isSendingCode: status === 'sendingCode',
    isVerifying: status === 'verifying', message, mobile, setCode, setMobile,
    statusLabel: labels[status], verification,
  }
}
