import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto'
import type { AccountContext, AccountSummary, MusicProvider, PlatformSource } from '@/shared/contracts'
import { PlatformError } from '../platform/request'

type TicketAccount = AccountContext & { sessionToken: string; session: { accounts: Pick<AccountSummary, 'id' | 'provider' | 'credentialVersion' | 'authorizationStatus'>[] } }

type Ticket = {
  expiresAt: number
  accountId: string
  revision: number
  bindingId: string
  credentialVersion: string
  sessionHash: string
  trackId: string
  provider: MusicProvider
  source: PlatformSource
}

const MAX_TICKET_MS = 120_000
const MAX_TICKET_LENGTH = 1800
const MEDIA_CONNECT_TIMEOUT_MS = 10_000
const MEDIA_IDLE_TIMEOUT_MS = 20_000
const mediaDomains: Record<MusicProvider, string[]> = {
  netease: ['music.126.net', 'music.163.com', 'vod.126.net'],
  kugou: ['kugou.com', 'kgimg.com', 'kugou.net', 'kgimg.net', 'kugoucdn.com'],
  qq: ['qqmusic.qq.com', 'music.tc.qq.com', 'music.qq.com', 'gtimg.cn'],
}
const qqAvatarDomains = [...mediaDomains.qq, 'qlogo.cn', 'qpic.cn']

export function mediaTarget(value: string, provider: MusicProvider, base?: URL, kind: 'avatar' | 'audio' = 'audio') {
  let url: URL
  try {
    url = new URL(value, base)
  } catch {
    throw new PlatformError(502, 'INVALID_MEDIA_SOURCE', '平台音源地址无效')
  }
  const domains = kind === 'avatar' && provider === 'qq' ? qqAvatarDomains : mediaDomains[provider]
  if (!['http:', 'https:'].includes(url.protocol) || url.port || url.username || url.password ||
      !domains.some((domain) => url.hostname === domain || url.hostname.endsWith('.' + domain))) {
    throw new PlatformError(502, 'INVALID_MEDIA_SOURCE', '平台音源地址无效')
  }
  // 酷狗部分音频节点只支持 HTTP，保留原协议，但不允许 HTTPS 重定向降级。
  const allowHttp = kind === 'audio' && provider === 'kugou' && base?.protocol !== 'https:'
  if (url.protocol === 'http:' && !allowHttp) url.protocol = 'https:'
  return url
}

export function avatarTarget(value: string, provider: MusicProvider, base?: URL) {
  return mediaTarget(value, provider, base, 'avatar')
}

function mediaBackupUrls(source: PlatformSource, primary: URL, provider: MusicProvider) {
  const urls = new Set<string>()
  for (const candidate of source.backupUrls ?? []) {
    try {
      const url = mediaTarget(candidate, provider)
      if (url.href !== primary.href) urls.add(url.href)
    } catch {
      // 平台给出的备用地址也必须通过音源地址校验。
    }
    if (urls.size === 2) break
  }
  return [...urls]
}

function sessionHash(token: string) {
  return createHash('sha256').update(token).digest('base64url')
}

function ticketKey() {
  const secret = process.env.APP_INTERNAL_TOKEN
  if (!secret) throw new PlatformError(503, 'SERVICE_UNAVAILABLE', '音源服务暂时不可用')
  return Buffer.from(hkdfSync('sha256', secret, '', 'LunarChant media ticket v1', 32))
}

export function createMediaTicket(account: TicketAccount, trackId: string, provider: MusicProvider, source: PlatformSource) {
  const url = mediaTarget(source.url, provider)
  const now = Date.now()
  const expiresAt = Math.min(Date.parse(source.expiresAt), now + MAX_TICKET_MS)
  if (!Number.isFinite(expiresAt) || expiresAt <= now) throw new PlatformError(410, 'SOURCE_EXPIRED', '平台音源已过期')
  const binding = account.session.accounts.find((item) => item.provider === provider)
  if (binding?.authorizationStatus !== 'AUTHORIZED') throw new PlatformError(409, 'ACCOUNT_CHANGED', '平台授权已变更')
  const backupUrls = mediaBackupUrls(source, url, provider)
  const ticket: Ticket = {
    bindingId: binding.id, credentialVersion: binding.credentialVersion,
    accountId: account.accountId, revision: account.revision, sessionHash: sessionHash(account.sessionToken),
    trackId, provider, source: { ...source, url: url.href, backupUrls: undefined }, expiresAt,
  }
  for (const backupUrl of backupUrls) {
    const candidates = [...(ticket.source.backupUrls ?? []), backupUrl]
    const candidateTicket = { ...ticket, source: { ...ticket.source, backupUrls: candidates } }
    const payloadSize = Buffer.byteLength(JSON.stringify(candidateTicket))
    if (Math.ceil((payloadSize + 28) * 4 / 3) <= MAX_TICKET_LENGTH) ticket.source.backupUrls = candidates
  }
  const nonce = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', ticketKey(), nonce)
  const body = Buffer.concat([cipher.update(JSON.stringify(ticket), 'utf8'), cipher.final()])
  const id = Buffer.concat([nonce, cipher.getAuthTag(), body]).toString('base64url')
  if (id.length > MAX_TICKET_LENGTH) throw new PlatformError(502, 'INVALID_MEDIA_SOURCE', '平台音源地址无效')
  return {
    mediaUrl: '/api/v1/media/audio/' + id, expiresAt: new Date(expiresAt).toISOString(), durationMs: source.durationMs,
    ...(source.quality ? { quality: source.quality } : {}), ...(source.preview ? { preview: true } : {}),
  }
}

export function getMediaTicket(id: string, account: TicketAccount) {
  let ticket: Ticket | undefined
  if (id.length > 38 && id.length <= MAX_TICKET_LENGTH && /^[\w-]+$/.test(id)) {
    const key = ticketKey()
    try {
      const data = Buffer.from(id, 'base64url')
      const decipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12))
      decipher.setAuthTag(data.subarray(12, 28))
      ticket = JSON.parse(Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString('utf8')) as Ticket
    } catch {
      // Expired or invalid media tickets share a single public response.
    }
  }
  if (!ticket || ticket.expiresAt <= Date.now()) {
    throw new PlatformError(410, 'SOURCE_EXPIRED', '音源票据已过期')
  }
  const binding = account.session.accounts.find((item) => item.provider === ticket.provider)
  if (binding?.authorizationStatus !== 'AUTHORIZED' || binding.id !== ticket.bindingId || binding.credentialVersion !== ticket.credentialVersion ||
      account.accountId !== ticket.accountId || account.revision !== ticket.revision ||
      sessionHash(account.sessionToken) !== ticket.sessionHash) {
    throw new PlatformError(409, 'ACCOUNT_CHANGED', '当前账号已切换')
  }
  return ticket
}

export function checkRange(range: string | null) {
  if (range === null) return null
  const match = /^bytes=(\d{0,16})-(\d{0,16})$/i.exec(range)
  if (!match || (!match[1] && !match[2]) ||
    (!match[1] && BigInt(match[2]) === BigInt(0)) ||
    (match[1] && match[2] && BigInt(match[1]) > BigInt(match[2]))) {
    throw new PlatformError(416, 'BAD_RANGE', '只支持有效的单段字节范围')
  }
  return range
}

const allowedRequestHeaders = ['accept', 'origin', 'referer', 'user-agent']
const allowedResponseHeaders = ['accept-ranges', 'content-length', 'content-range', 'content-type', 'etag', 'last-modified']
const redirectStatuses = [301, 302, 303, 307, 308]

function mediaFailure(ticket: Ticket, host: string, requestId: string, error: PlatformError, details: { upstreamStatus?: number; networkCode?: string } = {}) {
  console.warn('[music-media] ' + JSON.stringify({ requestId, provider: ticket.provider, host, code: error.code, backupCount: ticket.source.backupUrls?.length ?? 0, ...details }))
  return error
}

function mediaNetworkError(error: unknown) {
  const cause = error instanceof Error ? error.cause : undefined
  const rawCode = cause && typeof cause === 'object' && 'code' in cause ? cause.code : undefined
  const networkCode = typeof rawCode === 'string' && /^[A-Z0-9_]+$/.test(rawCode) ? rawCode : undefined
  if (networkCode === 'ENOTFOUND' || networkCode === 'EAI_AGAIN') {
    return { networkCode, error: new PlatformError(502, 'MEDIA_DNS_FAILED', '无法解析平台音频服务器地址，请检查网络后重试。') }
  }
  if (networkCode && /^(ERR_TLS_|CERT_|UNABLE_TO_VERIFY_|DEPTH_ZERO_|SELF_SIGNED_)/.test(networkCode)) {
    const message = networkCode === 'ERR_TLS_CERT_ALTNAME_INVALID'
      ? '平台音频服务器的安全证书与域名不匹配。'
      : '无法与平台音频服务器建立安全连接，请稍后重试。'
    return { networkCode, error: new PlatformError(502, 'MEDIA_TLS_FAILED', message) }
  }
  if (networkCode === 'UND_ERR_CONNECT_TIMEOUT' || networkCode === 'ETIMEDOUT') {
    return { networkCode, error: new PlatformError(504, 'MEDIA_TIMEOUT', '平台音频服务器连接超时，请重试。') }
  }
  return { networkCode, error: new PlatformError(502, 'MEDIA_CONNECT_FAILED', '连接平台音频服务器失败，请检查网络后重试。') }
}

function mediaHttpError(status: number) {
  switch (status) {
    case 401:
    case 403:
      return new PlatformError(502, 'MEDIA_ACCESS_DENIED', '平台音频服务器拒绝了这次请求，请重试。')
    case 404:
      return new PlatformError(404, 'MEDIA_NOT_FOUND', '平台音频服务器找不到这首歌的音源。')
    case 410:
      return new PlatformError(410, 'SOURCE_EXPIRED', '平台音源已过期，请重试。')
    case 429:
      return new PlatformError(429, 'MEDIA_RATE_LIMITED', '平台音频服务器限流，请稍后重试。')
    case 504:
      return new PlatformError(504, 'MEDIA_TIMEOUT', '平台音频服务器响应超时，请重试。')
    default:
      return new PlatformError(502, 'MEDIA_UPSTREAM_ERROR', '平台音频服务器暂时不可用，请稍后重试。')
  }
}

function mediaBody(body: ReadableStream<Uint8Array>, connection: AbortController) {
  const reader = body.getReader()
  return new ReadableStream<Uint8Array>({
    async pull(target) {
      const timer = setTimeout(() => connection.abort(), MEDIA_IDLE_TIMEOUT_MS)
      try {
        const { done, value } = await reader.read()
        if (done) target.close()
        else target.enqueue(value)
      } finally {
        clearTimeout(timer)
      }
    },
    async cancel(reason) {
      await reader.cancel(reason)
    },
  })
}

export async function streamMedia(ticket: Ticket, range: string | null, signal: AbortSignal, requestId: string) {
  const deadline = Date.now() + MEDIA_CONNECT_TIMEOUT_MS
  const primary = mediaTarget(ticket.source.url, ticket.provider)
  const candidates = [primary.href, ...mediaBackupUrls(ticket.source, primary, ticket.provider)]
  for (const [index, candidate] of candidates.entries()) {
    try {
      return await streamFromMediaUrl(ticket, new URL(candidate), range, signal, requestId, deadline)
    } catch (error) {
      if (index === candidates.length - 1 || signal.aborted || Date.now() >= deadline ||
          !(error instanceof PlatformError) || !['MEDIA_TLS_FAILED', 'MEDIA_DNS_FAILED', 'MEDIA_CONNECT_FAILED'].includes(error.code)) throw error
    }
  }
  throw new PlatformError(502, 'MEDIA_UPSTREAM_ERROR', '平台音频服务器暂时不可用，请稍后重试。')
}

async function streamFromMediaUrl(ticket: Ticket, initialUrl: URL, range: string | null, signal: AbortSignal, requestId: string, deadline: number) {
  let url = initialUrl
  const headers = new Headers()
  const sourceHeaders = new Headers(ticket.source.headers)
  for (const name of allowedRequestHeaders) {
    const value = sourceHeaders.get(name)
    if (value) headers.set(name, value)
  }
  if (range) headers.set('Range', range)
  headers.set('Accept-Encoding', 'identity')

  for (let hop = 0; hop <= 4; hop++) {
    const connection = new AbortController()
    const timer = setTimeout(() => connection.abort(), Math.max(0, deadline - Date.now()))
    let upstream: Response
    try {
      upstream = await fetch(url, { headers, signal: AbortSignal.any([signal, connection.signal]), redirect: 'manual', cache: 'no-store' })
    } catch (error) {
      if (signal.aborted) throw signal.reason
      if (connection.signal.aborted) {
        throw mediaFailure(ticket, url.hostname, requestId, mediaHttpError(504))
      }
      const failure = mediaNetworkError(error)
      throw mediaFailure(ticket, url.hostname, requestId, failure.error, { networkCode: failure.networkCode })
    } finally {
      clearTimeout(timer)
    }
    if (redirectStatuses.includes(upstream.status)) {
      const location = upstream.headers.get('Location')
      await upstream.body?.cancel()
      if (!location || hop === 4) break
      url = mediaTarget(location, ticket.provider, url)
      continue
    }

    if (![200, 206, 416].includes(upstream.status)) {
      await upstream.body?.cancel()
      throw mediaFailure(ticket, url.hostname, requestId, mediaHttpError(upstream.status), { upstreamStatus: upstream.status })
    }

    const output = new Headers({
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Request-Id': requestId,
    })
    if (upstream.status === 416) {
      const contentRange = upstream.headers.get('Content-Range')
      if (contentRange) output.set('Content-Range', contentRange)
      await upstream.body?.cancel()
      return new Response(null, { status: 416, headers: output })
    }

    const mime = upstream.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase()
    if (mime && !mime.startsWith('audio/') && !['application/octet-stream', 'video/mp4'].includes(mime)) {
      await upstream.body?.cancel()
      throw mediaFailure(ticket, url.hostname, requestId, new PlatformError(502, 'INVALID_MEDIA_TYPE', '平台没有返回可播放的音频。'))
    }
    for (const name of allowedResponseHeaders) {
      const value = upstream.headers.get(name)
      if (value) output.set(name, value)
    }
    if (!mime) output.set('Content-Type', 'application/octet-stream')
    return new Response(upstream.body && mediaBody(upstream.body, connection), { status: upstream.status, headers: output })
  }
  throw new PlatformError(502, 'INVALID_MEDIA_REDIRECT', '平台音源重定向无效')
}
