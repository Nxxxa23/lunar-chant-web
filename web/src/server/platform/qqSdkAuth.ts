import 'server-only'
import { login_qr_create, login_status } from 'qqmusic-api-enhanced'
import checkQr from 'qqmusic-api-enhanced/module/login_qr_check.js'
import type { AuthAttempt, PlatformAuthContext, PlatformAuthResult, QqAuthChannel } from '@/shared/contracts'
import { platformFetch, PlatformError } from './request'
import { invalidQqResponse, qqCall, sdkCredential } from './qqSdk'

async function wechatImage(value?: string) {
  const url = value && URL.parse(value)
  if (!url || url.origin !== 'https://open.weixin.qq.com' || !url.pathname.startsWith('/connect/qrcode/') || url.username || url.password) {
    throw invalidQqResponse('qq-wechat-qr')
  }
  const response = await platformFetch(url)
  const data = Buffer.from(await response.arrayBuffer())
  const mime = response.headers.get('content-type')?.split(';')[0]
  if (!response.ok || (mime !== 'image/jpeg' && mime !== 'image/png') || !data.length || data.length > 700000) {
    throw invalidQqResponse('qq-wechat-qr')
  }
  return 'data:' + mime + ';base64,' + data.toString('base64')
}

export async function createMusicQr(attempt: AuthAttempt, channel: QqAuthChannel): Promise<PlatformAuthResult> {
  const type = channel === 'qq' ? 'qq' : 'wx'
  const result = await qqCall('qq-qr-start', () => login_qr_create({ type }))
  const { guid, qrsig, ptqrtoken, uuid } = result
  if (result.code !== 200 || result.type !== type || (type === 'qq' ? !qrsig || ptqrtoken == null : !uuid)) {
    throw invalidQqResponse('qq-qr-start', result.code)
  }
  const qrUrl = type === 'qq' ? result.qrimg : await wechatImage(result.qrurl)
  if (!qrUrl || qrUrl.length > 1000000 || !/^data:image\/(png|jpeg);base64,[\w+/]+=*$/.test(qrUrl)) {
    throw invalidQqResponse('qq-qr-image')
  }
  return {
    attempt: { ...attempt, qrUrl, pollAfterMs: 1800 },
    context: { flow: 'qr', channel, qqQr: { type, guid, qrsig, ptqrtoken, uuid } },
  }
}

export async function pollMusicQr(attempt: AuthAttempt, context: PlatformAuthContext): Promise<PlatformAuthResult> {
  const qr = context.qqQr
  if (!qr || !context.channel || qr.type !== (context.channel === 'wechat' ? 'wx' : 'qq')) {
    throw new PlatformError(409, 'INVALID_AUTH_STATE', '请重新生成QQ音乐二维码。')
  }
  const result = await qqCall('qq-qr-poll', (signal) => checkQr(qr, undefined, {
    fetch: (url, init) => fetch(url, { ...init, cache: 'no-store', signal: init?.signal ? AbortSignal.any([signal, init.signal]) : signal }),
  }), 26000)
  if (result.code === 801 || result.code === 802) {
    return { attempt: { ...attempt, status: result.code === 802 ? 'scanned' : 'pending' }, context }
  }
  const terminal = { id: attempt.id, expiresAt: attempt.expiresAt }
  const cleared = { flow: 'qr', channel: context.channel } as const
  if (result.code === 800 || result.code === 803) {
    return { attempt: { ...terminal, status: result.code === 800 ? 'expired' : 'failed' }, context: cleared }
  }
  if (result.code !== 200 || typeof result.cookieStr !== 'string' || !result.cookieStr) {
    const message = result.reason === 'device_limit' ? 'QQ音乐登录设备已达上限，请在官方客户端管理设备后重试。'
      : result.reason === 'rate_limited' ? 'QQ音乐登录请求过于频繁，请稍后重试。'
      : 'QQ音乐未确认本次授权，请刷新二维码后重试。'
    throw new PlatformError(403, 'PLATFORM_LOGIN_RESTRICTED', message, {
      provider: 'qq', operation: 'qq-qr-confirm', upstreamCode: typeof result.upstreamCode === 'number' ? result.upstreamCode : result.code,
    })
  }
  const profile = await qqCall('qq-login-profile', () => login_status({ cookie: result.cookieStr }))
  const account = profile.account
  const id = account?.userId?.trim().replace(/^o(?=\d+$)/, '')
  if (!profile.isLogin || !id || id === '0' || id.length > 255 || /[\s\p{Cc}]/u.test(id)) {
    throw new PlatformError(409, 'QQ_PROFILE_UNAVAILABLE', '已扫码，但未能确认QQ音乐账号信息，请刷新二维码后重试。', {
      provider: 'qq', operation: 'qq-login-profile', upstreamCode: profile.code,
    })
  }
  const avatar = account.avatarUrl ? URL.parse(account.avatarUrl) : null
  if (avatar?.protocol === 'http:') avatar.protocol = 'https:'
  return {
    attempt: { ...terminal, status: 'confirmed' }, context: cleared,
    confirmed: {
      providerUserId: id, nickname: account.nickname || 'QQ音乐用户', vip: account.vipStatus === 'vip',
      avatarUrl: avatar?.protocol === 'https:' && !avatar.username && !avatar.password ? avatar.href : null,
      credential: sdkCredential(profile.cookieStr || result.cookieStr),
    },
  }
}
