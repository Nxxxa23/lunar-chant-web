import { useState } from 'react'
import { pollAuth } from './authApi'
import { authErrorMessage } from './loginSessionUtils'
import { useAccountState } from './useAccountState'
import { startLogin, useLoginAttempt } from './useLoginAttempt'

const QR_POLL_INTERVAL_MS = 1800

function waitForPoll(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const timer = window.setTimeout(done, ms)
    function done() {
      window.clearTimeout(timer)
      signal.removeEventListener('abort', done)
      resolve()
    }
    signal.addEventListener('abort', done, { once: true })
  })
}

export function useNeteaseLoginFlow() {
  const { session, isSwitching, acceptLogin, removeAccount } = useAccountState()
  const currentAccount = session.activeAccount
  const attempt = useLoginAttempt()
  const [qrImage, setQrImage] = useState('')
  const [isLoading, setIsLoading] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  function cancelLogin() {
    attempt.cancel()
    setQrImage('')
    setIsLoading(false)
    setMessage(null)
    setErrorMessage(null)
  }

  async function startNeteaseQrLogin() {
    if (isLoading || isSwitching) return
    const run = attempt.begin()
    const { signal } = run.controller
    setIsLoading(true)
    setMessage(null)
    setErrorMessage(null)
    setQrImage('')

    let checking = false
    try {
      let next = await startLogin(run, { provider: 'netease', flow: 'qr' })
      if (!next || signal.aborted) return
      const id = next.id
      let interval = next.pollAfterMs ?? QR_POLL_INTERVAL_MS
      setQrImage(next.qrUrl ?? '')
      setIsLoading(false)
      setMessage('请使用网易云音乐 App 扫码确认登录。')

      while (next.status === 'pending' || next.status === 'scanned') {
        if (Date.parse(next.expiresAt) <= Date.now()) break
        checking = true
        next = await pollAuth(id)
        if (signal.aborted) return
        if (next.status !== 'pending' && next.status !== 'scanned') break

        if (next.qrUrl) setQrImage(next.qrUrl)
        setMessage(next.status === 'scanned' ? '已扫码，请在手机上确认登录。' : '等待扫码。')
        interval = next.pollAfterMs ?? interval
        const remaining = Date.parse(next.expiresAt) - Date.now()
        if (remaining > 0) await waitForPoll(Math.min(interval, remaining), signal)
        if (signal.aborted) return
      }

      if (next.status === 'confirmed' && next.session) {
        attempt.finish()
        setMessage('网易云登录成功。')
        acceptLogin(next.session)
      } else if (next.status === 'expired' || Date.parse(next.expiresAt) <= Date.now()) {
        setMessage('二维码已过期，请刷新后重试。')
      } else {
        setMessage(null)
        setErrorMessage('网易云二维码状态检查失败，请刷新二维码后重试。')
      }
    } catch (error) {
      if (signal.aborted) return
      setMessage(null)
      setErrorMessage(authErrorMessage(error, checking
        ? '网易云二维码状态检查失败，请刷新二维码后重试。'
        : '网易云二维码生成失败，请稍后再试。'))
    } finally {
      if (!signal.aborted) setIsLoading(false)
    }
  }

  async function handleLogout() {
    if (isSwitching) return
    if (currentAccount?.provider !== 'netease') {
      setMessage(null)
      setErrorMessage('当前没有选中的网易云登录记录可删除。')
      return
    }
    cancelLogin()
    try {
      await removeAccount(currentAccount.id)
      setMessage('已删除当前网易云账号登录记录，云端数据已保留。')
    } catch (error) {
      setErrorMessage(authErrorMessage(error, '删除网易云账号登录记录失败，请重试。'))
    }
  }

  return {
    cancelLogin, errorMessage, handleLogout, isLoading, isNeteaseLoggedIn: currentAccount?.provider === 'netease',
    message, qrImage, startNeteaseQrLogin,
  }
}
