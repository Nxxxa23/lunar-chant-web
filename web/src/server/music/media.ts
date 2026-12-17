import { createHash, randomBytes } from 'node:crypto'
import type { AccountContext, MusicProvider, PlatformSource } from '@/shared/contracts'
import { PlatformError } from '../platform/request'

type TicketAccount = AccountContext & { sessionToken: string }

type Ticket = {
  expiresAt: number
  accountId: string
  revision: number
  sessionHash: string
  trackId: string
  provider: MusicProvider
  source: PlatformSource
}

const MAX_TICKETS = 4096
const MAX_TICKET_MS = 120_000
const tickets = new Map<string, Ticket>()
const mediaDomains: Record<MusicProvider, string[]> = {
  netease: ['music.126.net', 'music.163.com', 'vod.126.net'],
  kugou: ['kugou.com', 'kgimg.com', 'kugou.net', 'kgimg.net', 'kugoucdn.com'],
  qq: ['qqmusic.qq.com', 'music.tc.qq.com', 'music.qq.com', 'gtimg.cn'],
}

export function mediaTarget(value: string, provider: MusicProvider, base?: URL) {
  let url: URL
  try {
    url = new URL(value, base)
  } catch {
    throw new PlatformError(502, 'INVALID_MEDIA_SOURCE', '平台音源地址无效')
  }
  if (url.protocol === 'http:' && !url.port) url.protocol = 'https:'
  if (url.protocol !== 'https:' || url.port || url.username || url.password ||
      !mediaDomains[provider].some((domain) => url.hostname === domain || url.hostname.endsWith('.' + domain))) {
    throw new PlatformError(502, 'INVALID_MEDIA_SOURCE', '平台音源地址无效')
  }
  return url
}

function sessionHash(token: string) {
  return createHash('sha256').update(token).digest('base64url')
}

export function createMediaTicket(account: TicketAccount, trackId: string, provider: MusicProvider, source: PlatformSource) {
  const url = mediaTarget(source.url, provider)
  const now = Date.now()
  const expiresAt = Math.min(Date.parse(source.expiresAt), now + MAX_TICKET_MS)
  if (!Number.isFinite(expiresAt) || expiresAt <= now) throw new PlatformError(410, 'SOURCE_EXPIRED', '平台音源已过期')
  for (const [id, ticket] of tickets) {
    if (ticket.expiresAt <= now) tickets.delete(id)
  }
  if (tickets.size >= MAX_TICKETS) throw new PlatformError(503, 'MEDIA_BUSY', '音源请求繁忙，请稍后再试')

  const id = randomBytes(24).toString('base64url')
  tickets.set(id, {
    accountId: account.accountId, revision: account.revision, sessionHash: sessionHash(account.sessionToken),
    trackId, provider, source: { ...source, url: url.href }, expiresAt,
  })
  return { mediaUrl: '/api/v1/media/audio/' + id, expiresAt: new Date(expiresAt).toISOString(), durationMs: source.durationMs }
}

export function getMediaTicket(id: string, account: TicketAccount) {
  const ticket = /^[\w-]{32}$/.test(id) ? tickets.get(id) : undefined
  if (!ticket || ticket.expiresAt <= Date.now()) {
    tickets.delete(id)
    throw new PlatformError(410, 'SOURCE_EXPIRED', '音源票据已过期')
  }
  if (account.accountId !== ticket.accountId || account.revision !== ticket.revision ||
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

export async function streamMedia(ticket: Ticket, range: string | null, signal: AbortSignal, requestId: string) {
  let url = mediaTarget(ticket.source.url, ticket.provider)
  const headers = new Headers()
  const sourceHeaders = new Headers(ticket.source.headers)
  for (const name of allowedRequestHeaders) {
    const value = sourceHeaders.get(name)
    if (value) headers.set(name, value)
  }
  if (range) headers.set('Range', range)
  headers.set('Accept-Encoding', 'identity')

  for (let hop = 0; hop <= 4; hop++) {
    const upstream = await fetch(url, { headers, signal, redirect: 'manual', cache: 'no-store' })
    if (redirectStatuses.includes(upstream.status)) {
      const location = upstream.headers.get('Location')
      await upstream.body?.cancel()
      if (!location || hop === 4) break
      url = mediaTarget(location, ticket.provider, url)
      continue
    }

    if (![200, 206, 416].includes(upstream.status)) {
      await upstream.body?.cancel()
      const code = [401, 403, 404, 410].includes(upstream.status) ? 'SOURCE_EXPIRED' : 'MEDIA_UPSTREAM_ERROR'
      throw new PlatformError(code === 'SOURCE_EXPIRED' ? 410 : 502, code, '平台音源暂时不可用')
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
      throw new PlatformError(502, 'INVALID_MEDIA_TYPE', '平台没有返回可播放的音频')
    }
    for (const name of allowedResponseHeaders) {
      const value = upstream.headers.get(name)
      if (value) output.set(name, value)
    }
    if (!mime) output.set('Content-Type', 'application/octet-stream')
    return new Response(upstream.body, { status: upstream.status, headers: output })
  }
  throw new PlatformError(502, 'INVALID_MEDIA_REDIRECT', '平台音源重定向无效')
}
