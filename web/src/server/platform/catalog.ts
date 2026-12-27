import { createHash, randomUUID } from 'node:crypto'
import type { LyricsResult, MusicProvider, PlatformCredential, PlatformSource, RecommendationResult, SearchQuery, SearchResult, Track } from '@/shared/contracts'
import { fromProviderTrack, toViewTrack, trackPlaybackRequirement } from '@/shared/lib/trackContract'
import type { PlaybackQuality } from '@/shared/lib/playbackQuality'
import { parseLrc } from '@/features/lyrics/parseLrc'
import { getKugouLyrics, getKugouTopCardSongs, resolveKugouTrack, searchKugouTracks } from './kugouService'
import { getNeteaseDailyRecommend, getNeteaseLyrics, getNeteaseMoreSongs, resolveNeteaseTrack, searchNeteaseTracks } from './neteaseService'
import { getQqLyrics, getQqNewSongs, getQqPersonalSongs, getQqRisingSongs, getQqSearchPage, resolveQqTrack } from './qqMusicService'
import { readQqGatewayCredential } from './qqGateway'
import { sdkSession } from './qqSdk'
import { PlatformError, isRejectedPlatformCredential, platformErrorBody, reportPlatformFailure } from './request'

type ProviderTrack = Parameters<typeof fromProviderTrack>[1]

function canonicalTracks(provider: MusicProvider, tracks: ProviderTrack[]) {
  const result = new Map<string, Track>()
  for (const raw of tracks) {
    const item = fromProviderTrack(provider, raw)
    if (item && !result.has(item.id)) result.set(item.id, item)
  }
  return [...result.values()]
}

export async function recommendations({ provider, credential }: PlatformCredential, requestId = ''): Promise<RecommendationResult> {
  function failed(error: unknown, operation: string) {
    if (error instanceof Error && error.name === 'AbortError') throw error
    reportPlatformFailure(operation, error, requestId || undefined)
    return platformErrorBody(error, operation, requestId)
  }
  if (provider === 'qq') {
    const approved = readQqGatewayCredential(credential)
    if (approved) return (await import('./qqGatewayMusic')).qqGatewayRecommendations(approved, requestId)
    const cookie = sdkSession(credential)
    if (cookie) {
      const sections = await Promise.all((['vip', 'private', 'treasure', 'trend'] as const).map(async (key) => {
        try {
          const songs = key === 'treasure' ? await getQqNewSongs() : key === 'trend' ? await getQqRisingSongs(18) : await getQqPersonalSongs(cookie, key)
          return { key, items: canonicalTracks('qq', songs).slice(0, key === 'vip' || key === 'private' ? 12 : 18) }
        } catch (error) {
          if (isRejectedPlatformCredential(error)) throw error
          return { key, items: [], error: failed(error, 'qq-recommend-' + key) }
        }
      }))
      if (sections.every(section => section.error)) throw new PlatformError(502, 'UPSTREAM_UNAVAILABLE', 'QQ音乐未能返回推荐内容。')
      return { sections }
    }
    const cards = [['treasure', getQqNewSongs], ['trend', () => getQqRisingSongs(18)]] as const
    const results = await Promise.allSettled(cards.map(async ([key, load]) => ({
      key, items: canonicalTracks(provider, await load()).slice(0, 18),
    })))
    const first = results[0]
    if (first.status === 'rejected' && results.every((result) => result.status === 'rejected')) throw first.reason
    const unavailable = new PlatformError(503, 'QQ_PERSONAL_RECOMMENDATION_UNAVAILABLE', 'QQ音乐个性化推荐暂未开放授权。')
    const personal = (['vip', 'private'] as const).map((key) => ({
      key, items: [], error: platformErrorBody(unavailable, 'qq-recommend-' + key, requestId),
    }))
    const publicSections = results.map((result, index) => result.status === 'fulfilled' ? result.value : {
      key: cards[index][0], items: [], error: failed(result.reason, 'qq-recommend-' + cards[index][0]),
    })
    return { sections: [...personal, ...publicSections] }
  }
  if (provider === 'kugou') {
    const cards = [['vip', 3006, 12], ['private', 3001, 12], ['treasure', 3004, 18], ['trend', 3005, 18]] as const
    const results = await Promise.allSettled(cards.map(async ([key, id, limit]) => {
      const tracks = canonicalTracks(provider, await getKugouTopCardSongs(id, credential, key === 'vip' ? 30 : limit))
      const eligible = key === 'vip' ? tracks.filter((track) => trackPlaybackRequirement(track) === 'vip') : tracks
      return { key, items: eligible.slice(0, limit) }
    }))
    for (const result of results) {
      if (result.status === 'rejected' && isRejectedPlatformCredential(result.reason)) throw result.reason
    }
    const first = results[0]
    if (first.status === 'rejected' && results.every((result) => result.status === 'rejected')) throw first.reason
    return { sections: results.map((result, index) => result.status === 'fulfilled' ? result.value : {
      key: cards[index][0], items: [], error: failed(result.reason, 'kugou-recommend-' + cards[index][0]),
    }) }
  }

  const [daily, more] = await Promise.allSettled([
    getNeteaseDailyRecommend(credential),
    getNeteaseMoreSongs(credential),
  ])
  if (daily.status === 'rejected' && isRejectedPlatformCredential(daily.reason)) throw daily.reason
  if (more.status === 'rejected' && isRejectedPlatformCredential(more.reason)) throw more.reason
  const extra = more.status === 'fulfilled' ? more.value : []
  if (daily.status === 'rejected') {
    if (!extra.length) throw daily.reason
    const error = failed(daily.reason, provider + '-daily-recommendations')
    const items = canonicalTracks(provider, extra).slice(0, 36)
    const split = Math.ceil(items.length / 2)
    return { sections: [
      { key: 'vip', items: [], error }, { key: 'private', items: [], error },
      { key: 'treasure', items: items.slice(0, split) }, { key: 'trend', items: items.slice(split) },
    ] }
  }
  const items = canonicalTracks(provider, [...daily.value, ...extra]).slice(0, 60)
  const split = 24 + Math.ceil(Math.max(0, items.length - 24) / 2)
  const extraError = more.status === 'rejected' ? { error: failed(more.reason, provider + '-more-recommendations') } : {}
  return { sections: [
    { key: 'vip', items: items.slice(0, 12) },
    { key: 'private', items: items.slice(12, 24) },
    { key: 'treasure', items: items.slice(24, split), ...extraError },
    { key: 'trend', items: items.slice(split, 60), ...extraError },
  ] }
}

function invalidCursor() {
  return new PlatformError(400, 'INVALID_CURSOR', '搜索分页参数无效')
}

function searchPage({ provider, q, limit, cursor }: SearchQuery) {
  if (cursor == null) return { page: 1, previous: null }
  if (cursor.length > 2048 || !/^[\w-]+$/.test(cursor)) throw invalidCursor()
  try {
    const body = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
    if (body?.provider === provider && body.q === q && body.limit === limit &&
        Number.isSafeInteger(body.page) && body.page >= 2 && body.page <= 1000 &&
        typeof body.previous === 'string' && /^[\w-]{22}$/.test(body.previous)) {
      return { page: body.page as number, previous: body.previous as string }
    }
  } catch {
    // Malformed cursors receive the same response.
  }
  throw invalidCursor()
}

function hasNextPage(page: number, limit: number, result: { rawCount: number; total: unknown; hasMore: unknown }) {
  const { rawCount, hasMore, total } = result
  if (!rawCount || page >= 1000) return false
  if (hasMore === true || hasMore === 1 || hasMore === '1') return true
  if (hasMore === false || hasMore === 0 || hasMore === '0') return false
  if ((typeof total === 'number' || typeof total === 'string') && /^\d+$/.test(String(total))) {
    return page * limit < Number(total)
  }
  return rawCount >= limit
}

type SearchBinding = PlatformCredential & { accountId: string; credentialVersion: string }
type QqSearchPage = { tracks: (Track | null)[]; hasMore: boolean; expiresAt: number }
type QqSearchPosition = { page: number; offset: number; fingerprint: string | null; cachedPage?: QqSearchPage }
type QqSearchCursor = QqSearchPosition & {
  q: string
  limit: number
  scope: string
  seen: ReadonlySet<string>
  expiresAt: number
}

const qqSearchCursors = new Map<string, QqSearchCursor>()
const QQ_CURSOR_TTL_MS = 5 * 60_000
const QQ_SEARCH_PAGE_TTL_MS = 45_000
const QQ_CURSOR_MAX_IDS = 128_000
let qqCursorIdCount = 0

function qqSearchChanged() {
  return new PlatformError(409, 'SEARCH_RESULTS_CHANGED', 'QQ音乐搜索结果已更新，请刷新后继续搜索')
}

function getQqSearchCursor(q: string, limit: number, scope: string, cursor: string | null | undefined): QqSearchPosition & { seen: Set<string> } {
  if (cursor == null) return { page: 1, offset: 0, fingerprint: null, seen: new Set<string>() }
  if (!/^qq[.][0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(cursor)) throw invalidCursor()
  const state = qqSearchCursors.get(cursor)
  if (!state || state.expiresAt <= Date.now()) throw qqSearchChanged()
  if (state.q !== q || state.limit !== limit) throw invalidCursor()
  if (state.scope !== scope) throw qqSearchChanged()
  const { page, offset, fingerprint, cachedPage, seen } = state
  return { page, offset, fingerprint, cachedPage, seen: new Set(seen) }
}

function saveQqSearchCursor(q: string, limit: number, scope: string, position: QqSearchPosition, seen: ReadonlySet<string>) {
  const now = Date.now()
  for (const [cursor, state] of qqSearchCursors) {
    if (state.expiresAt > now && qqSearchCursors.size < 512 && qqCursorIdCount + seen.size <= QQ_CURSOR_MAX_IDS) break
    qqSearchCursors.delete(cursor)
    qqCursorIdCount -= state.seen.size
  }
  const token = 'qq.' + randomUUID()
  qqSearchCursors.set(token, { q, limit, scope, ...position, seen, expiresAt: now + QQ_CURSOR_TTL_MS })
  qqCursorIdCount += seen.size
  return token
}

function searchFingerprint(ids: (string | null)[]) {
  return createHash('sha256').update(JSON.stringify(ids)).digest('base64url').slice(0, 22)
}

async function readQqSearchPage(q: string, limit: number, position: QqSearchPosition, cookie?: string): Promise<QqSearchPage> {
  if (position.cachedPage && position.cachedPage.expiresAt > Date.now()) return position.cachedPage
  const { tracks, hasMore } = await getQqSearchPage(q, position.page, limit, cookie)
  return {
    tracks: tracks.map((track) => track && fromProviderTrack('qq', track)),
    hasMore,
    expiresAt: Date.now() + QQ_SEARCH_PAGE_TTL_MS,
  }
}

async function searchQq(q: string, limit: number, cursor: string | null | undefined, binding?: SearchBinding): Promise<SearchResult> {
  const cookie = binding?.provider === 'qq' ? sdkSession(binding.credential) : undefined
  const scope = binding && cookie ? binding.accountId + ':' + binding.credentialVersion : 'public'
  const { seen, ...start } = getQqSearchCursor(q, limit, scope, cursor)
  let position = start
  const items: Track[] = []
  for (let requests = 0; requests < 4 && items.length < limit; requests++) {
    const result = await readQqSearchPage(q, limit, position, cookie)
    const { tracks } = result
    const fingerprint = searchFingerprint(tracks.map((track) => track?.id ?? null))
    if (position.fingerprint !== null && position.fingerprint !== fingerprint) throw qqSearchChanged()

    let offset = position.offset
    for (; offset < tracks.length && items.length < limit; offset++) {
      const track = tracks[offset]
      if (!track || seen.has(track.id)) continue
      seen.add(track.id)
      items.push(track)
    }
    if (offset < tracks.length) {
      position = { page: position.page, offset, fingerprint, cachedPage: tracks.length <= 100 ? result : undefined }
      break
    }
    if (position.page >= 1000 || !result.hasMore) return { items, nextCursor: null }
    position = { page: position.page + 1, offset: 0, fingerprint: null }
  }
  return { items, nextCursor: items.length ? saveQqSearchCursor(q, limit, scope, position, seen) : null }
}

export async function search({ provider, q, cursor, limit = 20 }: SearchQuery, binding?: SearchBinding): Promise<SearchResult> {
  q = q.trim()
  if (!q || q.length > 100 || !Number.isInteger(limit) || limit < 1 || limit > 50) {
    throw new PlatformError(400, 'INVALID_SEARCH', '搜索词或分页参数无效')
  }
  if (provider === 'qq') return searchQq(q, limit, cursor, binding)
  const { page, previous } = searchPage({ provider, q, limit, cursor })
  const result = provider === 'netease'
    ? await searchNeteaseTracks(q, '', page, limit)
    : await searchKugouTracks(q, '', page, limit)
  const items = canonicalTracks(provider, result.tracks).slice(0, limit)
  const fingerprint = searchFingerprint(items.map((item) => item.id))
  if (fingerprint === previous) return { items: [], nextCursor: null }
  const nextCursor = items.length && hasNextPage(page, limit, result)
    ? Buffer.from(JSON.stringify({ provider, q, limit, page: page + 1, previous: fingerprint })).toString('base64url')
    : null
  return { items, nextCursor }
}

type TrackInput = PlatformCredential & { track: Track }

function checkProvider(provider: MusicProvider, track: Track) {
  if (provider !== track.provider) throw new PlatformError(409, 'ACCOUNT_CHANGED', '当前平台已切换')
}

export async function lyrics({ provider, credential, track }: TrackInput): Promise<LyricsResult> {
  checkProvider(provider, track)
  const approved = provider === 'qq' ? readQqGatewayCredential(credential) : undefined
  if (approved) return (await import('./qqGatewayMusic')).qqGatewayLyrics(approved, track.providerTrackKey)
  const session = provider === 'qq' ? sdkSession(credential) : undefined
  if (session) return (await import('./qqLyrics')).sdkLyrics(track, session)
  const input = toViewTrack(track)
  const result = provider === 'netease'
    ? await getNeteaseLyrics(input, credential)
    : provider === 'kugou'
      ? await getKugouLyrics(input, credential)
      : await getQqLyrics(input, credential)
  return { lines: !result ? [] : result.kind === 'krc' ? result.lines : parseLrc(result.raw) }
}

export async function resolveSource({ provider, credential, track, neteaseVip, quality }: TrackInput & { neteaseVip?: boolean; quality?: PlaybackQuality }): Promise<PlatformSource> {
  checkProvider(provider, track)
  const approved = provider === 'qq' ? readQqGatewayCredential(credential) : undefined
  if (approved) return (await import('./qqGatewayMusic')).qqGatewaySource(approved, track, quality)
  const session = provider === 'qq' ? sdkSession(credential) : undefined
  if (session) return (await import('./qqSource')).sdkSource(session, track, quality)
  const input = toViewTrack(track)
  const resolved = provider === 'netease'
    ? await resolveNeteaseTrack(input, credential, neteaseVip, quality)
    : provider === 'kugou'
      ? await resolveKugouTrack(input, credential, quality)
      : await resolveQqTrack(input, credential, quality)
  if (!resolved.audioUrl) throw new PlatformError(404, 'SOURCE_NOT_FOUND', '曲目暂无可用音源')
  return {
    url: resolved.audioUrl,
    ...(resolved.audioBackupUrls?.length ? { backupUrls: resolved.audioBackupUrls } : {}),
    headers: {},
    expiresAt: new Date(Date.now() + 120_000).toISOString(),
    durationMs: resolved.duration > 0 ? Math.round(resolved.duration * 1000) : track.durationMs,
    ...(resolved.resolvedQuality ? { quality: resolved.resolvedQuality } : {}),
  }
}
