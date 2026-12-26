import { PlatformError, platformFetch, rejectedPlatformCredential } from './request'

const credentialPrefix = 'qq-gateway:v1:'
const paths = new Set([
  '/auth/attempts', '/auth/attempts/poll', '/auth/attempts/cancel',
  '/membership', '/tracks/source', '/tracks/lyrics', '/recommendations',
  '/playlists', '/playlists/members',
])

function configuration() {
  const rawUrl = process.env.QQ_MUSIC_GATEWAY_URL
  const token = process.env.QQ_MUSIC_GATEWAY_TOKEN?.trim()
  const url = rawUrl ? URL.parse(rawUrl) : null
  const loopback = url && ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname)
  if (!url || !token || /[\r\n]/.test(token) || url.username || url.password || url.search || url.hash ||
      (url.protocol !== 'https:' && !(loopback && url.protocol === 'http:'))) return null
  return { url, token }
}

export function qqGatewayConfigured() {
  return configuration() !== null
}

function isCredential(value: string) {
  return value.length > 0 && value.length <= 8192 && value === value.trim() && !/[\r\n]/.test(value)
}

export function encodeQqGatewayCredential(value: string) {
  if (!isCredential(value)) throw new PlatformError(502, 'PLATFORM_INVALID_RESPONSE', 'QQ音乐未返回有效的授权凭据。')
  return credentialPrefix + value
}

export function readQqGatewayCredential(credential: string) {
  if (!credential.startsWith(credentialPrefix)) return undefined
  const value = credential.slice(credentialPrefix.length)
  if (!isCredential(value)) throw new PlatformError(502, 'QQ_GATEWAY_CREDENTIAL_INVALID', 'QQ音乐授权凭据无法读取。')
  return value
}

const playbackErrors = {
  SOURCE_NOT_FOUND: [404, 'QQ音乐未返回可播放音源。'],
  TRACK_VIP_REQUIRED: [403, '这首QQ音乐曲目需要会员权益。'],
  TRACK_PURCHASE_REQUIRED: [403, '这首QQ音乐曲目需要单独购买。'],
  TRACK_REGION_RESTRICTED: [403, 'QQ音乐限制了这首歌在当前地区的播放。'],
  TRACK_COPYRIGHT_RESTRICTED: [403, 'QQ音乐因版权限制无法播放这首歌。'],
  QQ_QUALITY_UNAVAILABLE: [409, 'QQ音乐没有提供所请求的音质。'],
} as const

export async function qqGatewayRequest(path: string, body: object): Promise<unknown> {
  if (!paths.has(path)) throw new PlatformError(500, 'QQ_GATEWAY_REQUEST_INVALID', 'QQ音乐网关操作无效。')
  const config = configuration()
  if (!config) throw new PlatformError(503, 'QQ_GATEWAY_NOT_CONFIGURED', '本站尚未配置QQ音乐授权服务。')
  const { url, token } = config
  url.pathname = url.pathname.replace(/\/+$/, '') + path
  const response = await platformFetch(url, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (response.status === 204) return undefined
  const payload: unknown = await response.json().catch(() => undefined)
  if (response.ok) {
    if (payload === undefined) throw new PlatformError(502, 'PLATFORM_INVALID_RESPONSE', 'QQ音乐返回了无法读取的数据。')
    return payload
  }

  const code = payload && typeof payload === 'object' && 'code' in payload && typeof payload.code === 'string' ? payload.code : ''
  if ((response.status === 403 || response.status === 409) && code === 'PLATFORM_REAUTH_REQUIRED') {
    throw rejectedPlatformCredential()
  }
  if (path === '/tracks/source' && Object.hasOwn(playbackErrors, code)) {
    const [status, message] = playbackErrors[code as keyof typeof playbackErrors]
    throw new PlatformError(status, code, message)
  }
  if (response.status === 429) throw new PlatformError(429, 'PLATFORM_RATE_LIMITED', 'QQ音乐请求过于频繁，请稍后重试。')
  if (response.status === 408 || response.status === 504) throw new PlatformError(504, 'PLATFORM_TIMEOUT', 'QQ音乐响应超时，请重试。')
  throw new PlatformError(502, 'QQ_GATEWAY_UNAVAILABLE', 'QQ音乐授权服务未能完成请求。', {
    provider: 'qq', operation: path, upstreamStatus: response.status,
  })
}
