import { useState, type FormEvent } from 'react'
import type { AuthAttempt } from '@/shared/contracts'
import { submitChallenge, verifyAuth } from './authApi'
import { authErrorMessage, providerLabels } from './loginSessionUtils'
import { openTencentCaptcha } from './tencentCaptcha'
import { useAccountState } from './useAccountState'
import { startLogin, useLoginAttempt } from './useLoginAttempt'

type Provider = 'kugou' | 'netease'
type LoginStatus = 'idle' | 'sendingCode' | 'needVerify' | 'verifying' | 'codeSent' | 'loggingIn' | 'loggedIn'

const labels: Record<LoginStatus, string> = {
  idle: '尚未登录',
  sendingCode: '正在发送验证码',
  needVerify: '等待安全验证',
  verifying: '正在安全验证',
  codeSent: '验证码已发送',
  loggingIn: '正在登录',
  loggedIn: '已登录酷狗',
}

export function useSmsLoginFlow(provider: Provider) {
  const { session, isSwitching, acceptLogin, removeAccount } = useAccountState()
  const currentAccount = session.activeAccount
  const isLoggedIn = currentAccount?.provider === provider
  const attempt = useLoginAttempt()
  const [mobile, setMobileValue] = useState('')
  const [code, setCode] = useState('')
  const [status, setStatus] = useState<Exclude<LoginStatus, 'loggedIn'>>('idle')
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
      setMessage(provider === 'kugou' ? '登录成功，已保存酷狗认证信息。' : '网易云登录成功。')
      acceptLogin(next.session)
      return
    }

    cancelLogin()
    setErrorMessage(next.status === 'expired' ? '登录尝试已过期，请重新获取验证码。' : `${name}登录失败，请重新获取验证码。`)
  }

  async function handleSendCode() {
    if (busy || mobile.length !== 11) return
    const run = attempt.begin()
    setVerification(null)
    setStatus('sendingCode')
    clearFeedback()
    try {
      const next = await startLogin(run, { provider, flow: 'sms', phone: mobile })
      if (next && !run.controller.signal.aborted) applyAttempt(next)
    } catch (error) {
      if (run.controller.signal.aborted) return
      setStatus('idle')
      setErrorMessage(authErrorMessage(error, provider === 'kugou' ? '验证码发送失败，请稍后重试。' : '网易云验证码发送失败，请稍后重试。'))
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
      const result = await openTencentCaptcha(verification.txAppId, signal)
      if (signal.aborted) return
      setMessage('安全验证已通过，正在重新发送短信验证码...')
      const next = await submitChallenge(id, result)
      if (!signal.aborted) applyAttempt(next)
    } catch (error) {
      if (signal.aborted) return
      setMessage(null)
      setStatus('needVerify')
      setErrorMessage(authErrorMessage(error, '安全验证失败，请重新尝试。'))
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
      setStatus('codeSent')
      setErrorMessage(authErrorMessage(error, provider === 'kugou' ? '验证码登录失败，请检查手机号和验证码。' : '网易云验证码登录失败，请检查手机号和验证码。'))
    }
  }

  async function handleLogout() {
    if (isSwitching) return
    clearFeedback()
    if (!isLoggedIn) {
      setErrorMessage(`当前没有选中的${name}登录记录可删除。`)
      return
    }
    cancelLogin()
    try {
      await removeAccount(currentAccount.id)
      setCode('')
      setMessage(`已删除当前${name}账号登录记录，云端数据已保留。`)
    } catch (error) {
      setErrorMessage(authErrorMessage(error, `删除${name}账号登录记录失败，请重试。`))
    }
  }

  return {
    busy, cancelLogin, code, errorMessage, handleLogin, handleLogout, handleSendCode, handleStartTencentCaptcha,
    isLoggedIn, isLoggingIn: status === 'loggingIn', isSendingCode: status === 'sendingCode',
    isVerifying: status === 'verifying', message, mobile, setCode, setMobile,
    statusLabel: labels[status === 'idle' && isLoggedIn ? 'loggedIn' : status], verification,
  }
}
