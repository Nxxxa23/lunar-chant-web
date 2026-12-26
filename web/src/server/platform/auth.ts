import { randomUUID } from 'node:crypto'
import type { AuthAttempt, AuthStatus, PlatformAuthContext, PlatformAuthInput, PlatformAuthResult, PlatformAuthState } from '@/shared/contracts'
import type { AuthSession } from '@/shared/types'
import { getKugouVerifyInfo, loginKugouByCode, sendKugouCaptcha, verifyKugouUserInfo } from './kugouService'
import { checkNeteaseQrLogin, createNeteaseQrImage, getNeteaseQrKey, loginNeteaseByCaptcha, sendNeteaseCaptcha } from './neteaseService'
import { cancelQqAuth, pollQqAuth, startQqAuth } from './qqAuth'
import { PlatformError } from './request'

const QR_POLL_INTERVAL_MS = 1_800
const QR_LIFETIME_MS = 5 * 60_000
const SMS_LIFETIME_MS = 10 * 60_000

function publicState(attempt: AuthAttempt, context: PlatformAuthContext, status: AuthStatus): PlatformAuthResult {
  return { attempt: { id: attempt.id, expiresAt: attempt.expiresAt, status }, context }
}

function confirmed(attempt: AuthAttempt, session: AuthSession, context: PlatformAuthContext): PlatformAuthResult {
  if (!session.userId || !session.cookie) return publicState(attempt, context, 'failed')
  return {
    ...publicState(attempt, { flow: context.flow }, 'confirmed'),
    confirmed: {
      providerUserId: session.userId,
      nickname: session.nickname ?? '',
      avatarUrl: session.displayAvatarUrl ?? session.avatarUrl ?? null,
      vip: session.hasVip ?? false,
      credential: session.cookie,
    },
  }
}

async function sendKugouSms(attempt: AuthAttempt, context: PlatformAuthContext, phone: string): Promise<PlatformAuthResult> {
  const result = await sendKugouCaptcha(phone)
  if (!result.requiresVerification) {
    if (!result.ok) throw new PlatformError(502, 'UPSTREAM_REQUEST_REJECTED', '酷狗未确认验证码是否已发送，请稍后重试。')
    return publicState(attempt, { flow: context.flow, phone }, 'sms_sent')
  }
  if (!result.ssaCode) throw new PlatformError(502, 'PLATFORM_INVALID_RESPONSE', '酷狗要求安全验证，但没有返回本次验证信息，请重新获取验证码。')

  const info = await getKugouVerifyInfo(result.ssaCode)
  if (info.vType !== 23) throw new PlatformError(403, 'CHALLENGE_UNSUPPORTED', '酷狗要求使用另一种安全验证，请先在酷狗音乐客户端确认账号状态。')
  if (!info.txAppId) throw new PlatformError(502, 'PLATFORM_INVALID_RESPONSE', '酷狗未提供滑块配置，请重新获取验证码。')
  const challenge = { vType: info.vType, txAppId: info.txAppId }
  return {
    attempt: { ...attempt, status: 'challenge_required', challenge },
    context: {
      flow: context.flow,
      phone,
      challenge: { ...challenge, eventId: result.ssaCode, sid: result.sid, edt: result.edt },
    },
  }
}

export async function startAuth({ provider, flow, channel, phone }: PlatformAuthInput): Promise<PlatformAuthResult> {
  const attempt: AuthAttempt = {
    id: randomUUID(),
    status: 'pending',
    expiresAt: new Date(Date.now() + (flow === 'qr' ? QR_LIFETIME_MS : SMS_LIFETIME_MS)).toISOString(),
  }

  if (provider === 'qq') {
    if (flow === 'qr' && (channel === 'qq' || channel === 'wechat')) return startQqAuth(attempt, channel)
    throw new PlatformError(400, 'AUTH_FLOW_UNSUPPORTED', '请选择QQ音乐扫码方式')
  }
  if (channel !== undefined) throw new PlatformError(400, 'AUTH_FLOW_UNSUPPORTED', '该平台不支持此登录方式')

  if (flow === 'qr' && provider === 'netease') {
    const { key } = await getNeteaseQrKey()
    const { qrImage } = await createNeteaseQrImage(key)
    return {
      attempt: { ...attempt, qrUrl: qrImage, pollAfterMs: QR_POLL_INTERVAL_MS },
      context: { flow, qrKey: key },
    }
  }

  if (flow !== 'sms') {
    throw new PlatformError(400, 'AUTH_FLOW_UNSUPPORTED', '该平台不支持此登录方式')
  }

  const mobile = phone?.trim()
  if (!mobile || !/^1\d{10}$/.test(mobile)) {
    throw new PlatformError(400, 'INVALID_PHONE', '请输入有效的手机号')
  }
  const context = { flow, phone: mobile }
  if (provider === 'kugou') return sendKugouSms(attempt, context, mobile)
  await sendNeteaseCaptcha(mobile)
  return publicState(attempt, context, 'sms_sent')
}

function isExpired(attempt: AuthAttempt) {
  const expires = Date.parse(attempt.expiresAt)
  return !Number.isFinite(expires) || expires <= Date.now()
}

export async function pollAuth({ provider, attempt, context }: PlatformAuthState): Promise<PlatformAuthResult> {
  if (isExpired(attempt)) return publicState(attempt, { flow: context.flow }, 'expired')
  if (provider === 'qq' && context.flow === 'qr' && ['pending', 'scanned'].includes(attempt.status)) {
    return pollQqAuth(attempt, context)
  }
  if (provider !== 'netease' || context.flow !== 'qr' || !context.qrKey || !['pending', 'scanned'].includes(attempt.status)) {
    throw new PlatformError(409, 'INVALID_AUTH_STATE', '当前登录尝试无法轮询')
  }

  const result = await checkNeteaseQrLogin(context.qrKey)
  if (result.status === 'authorized') {
    return result.session ? confirmed(attempt, result.session, context) : publicState(attempt, context, 'failed')
  }
  if (result.status === 'expired') return publicState(attempt, { flow: context.flow }, 'expired')
  return {
    attempt: { ...attempt, status: result.status === 'scanned' ? 'scanned' : 'pending' },
    context,
  }
}

export async function cancelAuth({ provider, attempt, context }: PlatformAuthState) {
  if (provider === 'qq' && context.flow === 'qr' && context.qqAttemptId && ['pending', 'scanned'].includes(attempt.status)) {
    await cancelQqAuth(context)
  }
}

export async function submitChallenge({ provider, attempt, context }: PlatformAuthState, result: unknown): Promise<PlatformAuthResult> {
  if (isExpired(attempt)) return publicState(attempt, { flow: context.flow }, 'expired')
  const challenge = context.challenge
  if (provider !== 'kugou' || attempt.status !== 'challenge_required' || !context.phone ||
      challenge?.vType !== 23 || typeof challenge.eventId !== 'string' || typeof challenge.txAppId !== 'string') {
    throw new PlatformError(409, 'INVALID_AUTH_STATE', '当前登录尝试没有待验证的滑块')
  }
  if (!result || typeof result !== 'object' || !('ticket' in result) || !('randstr' in result) ||
      typeof result.ticket !== 'string' || typeof result.randstr !== 'string' || !result.ticket || !result.randstr ||
      result.ticket.length > 8192 || result.randstr.length > 256) {
    throw new PlatformError(400, 'INVALID_CHALLENGE', '滑块验证结果无效')
  }
  const verifyCode = 'KGCodeTX|' + JSON.stringify({ ticket: result.ticket, randstr: result.randstr, txappid: challenge.txAppId })
  const response = await verifyKugouUserInfo({
    eventId: challenge.eventId,
    vType: challenge.vType,
    verifyCode,
    sid: typeof challenge.sid === 'string' ? challenge.sid : undefined,
    edt: typeof challenge.edt === 'string' ? challenge.edt : undefined,
  })
  if (!response.ok) throw new PlatformError(400, 'CHALLENGE_REJECTED', '酷狗安全验证未通过')
  return sendKugouSms(attempt, context, context.phone)
}

export async function verifyAuth({ provider, attempt, context }: PlatformAuthState, code: string): Promise<PlatformAuthResult> {
  if (isExpired(attempt)) return publicState(attempt, { flow: context.flow }, 'expired')
  if (attempt.status !== 'sms_sent' || context.flow !== 'sms' || !context.phone || provider === 'qq') {
    throw new PlatformError(409, 'INVALID_AUTH_STATE', '当前登录尝试无法校验短信')
  }
  if (typeof code !== 'string' || !/^\d{4,8}$/.test(code.trim())) {
    throw new PlatformError(400, 'INVALID_CODE', '请输入有效的短信验证码')
  }
  if (provider === 'netease') {
    const result = await loginNeteaseByCaptcha(context.phone, code.trim())
    return confirmed(attempt, result.session, context)
  }
  const result = await loginKugouByCode(context.phone, code.trim())
  return confirmed(attempt, { ...result, provider }, context)
}
