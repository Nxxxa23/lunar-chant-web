import { useState } from 'react'
import { ApiError } from '@/shared/api/browser'
import type { QqAuthChannel } from '@/shared/contracts'
import { pollAuth } from './authApi'
import { authErrorMessage } from './loginSessionUtils'
import { useAccountState } from './useAccountState'
import { startLogin, useLoginAttempt } from './useLoginAttempt'

const QR_POLL_INTERVAL_MS = 1800

type QrLoginInput = { provider: 'netease' } | { provider: 'qq'; channel: QqAuthChannel }

export const qqQrChannels = [
  { key: 'qq', app: '手机QQ' },
  { key: 'wechat', app: '微信' },
] as const

export function qqQrApp(channel: QqAuthChannel) {
  return channel === 'qq' ? qqQrChannels[0].app : qqQrChannels[1].app
}

function waitForPoll(ms: number, signal: AbortSignal) {
  if (signal.aborted) return Promise.resolve()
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

export function useQrLoginFlow(targetAccountId?: string) {
  const { isSwitching, acceptLogin, refreshAccount } = useAccountState()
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

  async function startQrLogin(input: QrLoginInput) {
    if (isSwitching) return
    const app = input.provider === 'netease' ? '网易云音乐 App ' : qqQrApp(input.channel)
    const providerName = input.provider === 'netease' ? '网易云' : 'QQ音乐'
    const request = { ...input, flow: 'qr' as const, targetAccountId }
    const run = attempt.begin()
    const { signal } = run.controller
    setIsLoading(true)
    setMessage(null)
    setErrorMessage(null)
    setQrImage('')

    let checking = false
    try {
      let next = await startLogin(run, request)
      if (!next || signal.aborted) return
      let interval = next.pollAfterMs ?? QR_POLL_INTERVAL_MS
      let failures = 0
      let renewed = false
      setQrImage(next.qrUrl ?? '')
      setIsLoading(false)
      setMessage(input.provider === 'qq' ? '请用' + app + '扫码。确认后，LunarChant将保存QQ音乐授权，可随时解绑。' : '请使用' + app + '扫码确认授权。')

      while (next.status === 'pending' || next.status === 'scanned') {
        if (Date.parse(next.expiresAt) <= Date.now()) break
        checking = true
        try {
          next = await pollAuth(next.id, signal)
          failures = 0
        } catch (error) {
          if (signal.aborted) return
          if (!renewed && error instanceof ApiError && error.code === 'RESOURCE_NOT_FOUND') {
            renewed = true
            setMessage('先前的授权已失效，正在生成新二维码。')
            const replacement = await startLogin(run, request)
            if (!replacement || signal.aborted) return
            next = replacement
            failures = 0
            interval = next.pollAfterMs ?? QR_POLL_INTERVAL_MS
            setQrImage(next.qrUrl ?? '')
            setMessage('二维码已更新，请使用' + app + '重新扫码。')
            continue
          }
          const retryable = error instanceof TypeError ||
            (error instanceof Error && error.name === 'TimeoutError') ||
            (error instanceof ApiError && (error.status === 429 || error.status >= 500))
          if (!retryable || ++failures > 3) throw error
          setMessage(providerName + '响应中断，正在重试扫码状态。')
          const retryAfter = error instanceof ApiError ? (error.retryAfter ?? 0) * 1000 : 0
          const remaining = Date.parse(next.expiresAt) - Date.now()
          await waitForPoll(Math.min(remaining, Math.max(retryAfter, interval * 2 ** (failures - 1))), signal)
          if (signal.aborted) return
          continue
        }
        if (signal.aborted) return
        if (next.status !== 'pending' && next.status !== 'scanned') break

        if (next.qrUrl) setQrImage(next.qrUrl)
        setMessage(next.status === 'scanned' ? '已扫码，请在手机上确认授权。' : input.provider === 'qq' ? '等待扫码。确认后，LunarChant将保存QQ音乐授权，可随时解绑。' : '等待扫码。')
        interval = next.pollAfterMs ?? interval
        const remaining = Date.parse(next.expiresAt) - Date.now()
        if (remaining > 0) await waitForPoll(Math.min(interval, remaining), signal)
        if (signal.aborted) return
      }

      if (next.status === 'confirmed' && next.session) {
        attempt.finish()
        setQrImage('')
        setMessage(providerName + (targetAccountId ? '重新授权成功。' : '绑定成功。'))
        acceptLogin(next.session)
      } else if (next.status === 'expired' || Date.parse(next.expiresAt) <= Date.now()) {
        setMessage('二维码已过期，请刷新后重试。')
      } else {
        setMessage(null)
        setErrorMessage(providerName + '二维码状态检查失败，请刷新二维码后重试。')
      }
    } catch (error) {
      if (signal.aborted) return
      if (checking) void refreshAccount().catch(() => {})
      setMessage(null)
      setErrorMessage(authErrorMessage(error, checking
        ? providerName + '二维码状态检查失败，请刷新二维码后重试。'
        : providerName + '二维码生成失败，请稍后再试。', checking ? '检查' + providerName + '扫码状态' : '获取' + providerName + '二维码'))
    } finally {
      if (!signal.aborted) setIsLoading(false)
    }
  }

  return {
    cancelAttempt: attempt.cancel, cancelLogin, errorMessage, isLoading,
    message, qrImage, startQrLogin,
  }
}
