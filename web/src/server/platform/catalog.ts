import { createHash } from 'node:crypto'
import type { LyricsResult, MusicProvider, PlatformCredential, PlatformSource, RecommendationResult, SearchQuery, SearchResult, Track } from '@/shared/contracts'
import { fromProviderTrack, toViewTrack, trackPlaybackRequirement } from '@/shared/lib/trackContract'
import type { PlaybackQuality } from '@/shared/lib/playbackQuality'
import { parseLrc } from '@/features/lyrics/parseLrc'
import { getKugouLyrics, getKugouTopCardSongs, resolveKugouTrack, searchKugouTracks } from './kugouService'
import { getNeteaseDailyRecommend, getNeteaseLyrics, getNeteaseMoreSongs, resolveNeteaseTrack, searchNeteaseTracks } from './neteaseService'
import { getQqDailyRecommend, getQqLyrics, getQqMoreSongs, resolveQqTrack } from './qqMusicService'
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
    provider === 'netease' ? getNeteaseDailyRecommend(credential) : getQqDailyRecommend(credential),
    provider === 'netease' ? getNeteaseMoreSongs(credential) : getQqMoreSongs(credential),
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
  const split = provider === 'netease' ? 24 + Math.ceil(Math.max(0, items.length - 24) / 2) : 42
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

export async function search({ provider, q, cursor, limit = 20 }: SearchQuery): Promise<SearchResult> {
  q = q.trim()
  if (!q || q.length > 100 || !Number.isInteger(limit) || limit < 1 || limit > 50) {
    throw new PlatformError(400, 'INVALID_SEARCH', '搜索词或分页参数无效')
  }
  const { page, previous } = searchPage({ provider, q, limit, cursor })
  const result = provider === 'netease'
    ? await searchNeteaseTracks(q, '', page, limit)
    : await searchKugouTracks(q, '', page, limit)
  const items = canonicalTracks(provider, result.tracks).slice(0, limit)
  const fingerprint = createHash('sha256').update(JSON.stringify(items.map((item) => item.id))).digest('base64url').slice(0, 22)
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
  const input = toViewTrack(track)
  const resolved = provider === 'netease'
    ? await resolveNeteaseTrack(input, credential, neteaseVip, quality)
    : provider === 'kugou'
      ? await resolveKugouTrack(input, credential, quality)
      : await resolveQqTrack(input, credential)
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
