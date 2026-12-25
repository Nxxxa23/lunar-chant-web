import type { LyricsResult, MusicProvider, PlatformCredential, PlatformSource, RecommendationResult, SearchResult, Track } from '@/shared/contracts'
import { fromProviderTrack, toViewTrack } from '@/shared/lib/trackContract'
import { parseLrc } from '@/features/lyrics/parseLrc'
import { getKugouLyrics, getKugouTopCardSongs, resolveKugouTrack, searchKugouTracks } from './kugouService'
import { getNeteaseDailyRecommend, getNeteaseLyrics, getNeteaseMoreSongs, resolveNeteaseTrack, searchNeteaseTracks } from './neteaseService'
import { getQqDailyRecommend, getQqLyrics, getQqMoreSongs, resolveQqTrack, searchQqTracks } from './qqMusicService'
import { PlatformError, isRejectedPlatformCredential, reportPlatformFailure } from './request'

type ProviderTrack = Parameters<typeof fromProviderTrack>[1]

function canonicalTracks(provider: MusicProvider, tracks: ProviderTrack[]) {
  const result = new Map<string, Track>()
  for (const raw of tracks) {
    const item = fromProviderTrack(provider, raw)
    if (item && !result.has(item.id)) result.set(item.id, item)
  }
  return [...result.values()]
}

export async function recommendations({ provider, credential }: PlatformCredential): Promise<RecommendationResult> {
  if (provider === 'kugou') {
    const cards = [['vip', 3006, 12], ['private', 3001, 12], ['treasure', 3004, 18], ['trend', 3005, 18]] as const
    const results = await Promise.allSettled(cards.map(async ([key, id, limit]) => ({
      key,
      items: canonicalTracks(provider, await getKugouTopCardSongs(id, credential, limit)).slice(0, limit),
    })))
    const first = results[0]
    if (first.status === 'rejected' && results.every((result) => result.status === 'rejected')) throw first.reason
    return { sections: results.map((result, index) =>
      result.status === 'fulfilled' ? result.value : { key: cards[index][0], items: [] }) }
  }

  const [daily, more] = await Promise.allSettled([
    provider === 'netease' ? getNeteaseDailyRecommend(credential) : getQqDailyRecommend(credential),
    provider === 'netease' ? getNeteaseMoreSongs(credential) : getQqMoreSongs(credential),
  ])
  if (daily.status === 'rejected' && isRejectedPlatformCredential(daily.reason)) throw daily.reason
  if (more.status === 'rejected') {
    if (isRejectedPlatformCredential(more.reason)) throw more.reason
    reportPlatformFailure(`${provider}-more-recommendations`, more.reason)
  }
  const extra = more.status === 'fulfilled' ? more.value : []
  if (daily.status === 'rejected') {
    if (!extra.length) throw daily.reason
    reportPlatformFailure(`${provider}-daily-recommendations`, daily.reason)
    const items = canonicalTracks(provider, extra).slice(0, 36)
    const split = Math.ceil(items.length / 2)
    return { sections: [
      { key: 'vip', items: [] }, { key: 'private', items: [] },
      { key: 'treasure', items: items.slice(0, split) }, { key: 'trend', items: items.slice(split) },
    ] }
  }
  const items = canonicalTracks(provider, [...daily.value, ...extra]).slice(0, 60)
  const split = provider === 'netease' ? 24 + Math.ceil(Math.max(0, items.length - 24) / 2) : 42
  return { sections: [
    { key: 'vip', items: items.slice(0, 12) },
    { key: 'private', items: items.slice(12, 24) },
    { key: 'treasure', items: items.slice(24, split) },
    { key: 'trend', items: items.slice(split, 60) },
  ] }
}

type SearchInput = PlatformCredential & { q: string; cursor?: string | null; limit?: number }

export function searchPage(q: string, limit: number, cursor?: string | null) {
  if (!cursor) return 1
  if (cursor.length > 2048 || !/^[\w-]+$/.test(cursor)) throw new PlatformError(400, 'INVALID_CURSOR', '搜索分页参数无效')
  try {
    const body: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
    if (body && typeof body === 'object' && 'q' in body && body.q === q && 'limit' in body && body.limit === limit &&
        'page' in body && typeof body.page === 'number' && Number.isSafeInteger(body.page) && body.page >= 2 && body.page <= 1000) {
      return body.page
    }
  } catch {
    // Malformed cursors receive the same response.
  }
  throw new PlatformError(400, 'INVALID_CURSOR', '搜索分页参数无效')
}

export async function search({ provider, credential, q, cursor, limit = 20 }: SearchInput): Promise<SearchResult> {
  const query = q.trim()
  if (!query) return { items: [], nextCursor: null }
  if (query.length > 120 || !Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new PlatformError(400, 'INVALID_SEARCH', '搜索词或分页参数无效')
  }
  const page = searchPage(query, limit, cursor)
  const tracks = provider === 'netease'
    ? await searchNeteaseTracks(query, credential, page, limit)
    : provider === 'kugou'
      ? await searchKugouTracks(query, credential, page, limit)
      : await searchQqTracks(query, credential, page, limit)
  const items = canonicalTracks(provider, tracks).slice(0, limit)
  const nextCursor = tracks.length >= limit && page < 1000
    ? Buffer.from(JSON.stringify({ q: query, limit, page: page + 1 })).toString('base64url')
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

export async function resolveSource({ provider, credential, track }: TrackInput): Promise<PlatformSource> {
  checkProvider(provider, track)
  const input = toViewTrack(track)
  const resolved = provider === 'netease'
    ? await resolveNeteaseTrack(input, credential)
    : provider === 'kugou'
      ? await resolveKugouTrack(input, credential)
      : await resolveQqTrack(input, credential)
  if (!resolved.audioUrl) throw new PlatformError(404, 'SOURCE_NOT_FOUND', '曲目暂无可用音源')
  return {
    url: resolved.audioUrl,
    headers: {},
    expiresAt: new Date(Date.now() + 120_000).toISOString(),
    durationMs: resolved.duration > 0 ? Math.round(resolved.duration * 1000) : track.durationMs,
  }
}
