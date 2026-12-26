import 'server-only'

import type { LyricsResult, PlaylistMember, PlatformSource, RecommendationResult, RemoteList, Track } from '@/shared/contracts'
import { getQualityOption, qqQualityCandidates, type PlaybackQuality } from '@/shared/lib/playbackQuality'
import { asRecord } from '@/server/account/http'
import { checkedTrack } from '@/server/account/library'
import { mediaTarget } from '@/server/music/media'
import { qqGatewayRequest } from './qqGateway'
import { PlatformError, platformErrorBody } from './request'

function invalid(operation: string): never {
  throw new PlatformError(502, 'PLATFORM_INVALID_RESPONSE', 'QQ音乐返回的数据不完整或无法识别。', { provider: 'qq', operation })
}

function track(value: unknown, operation: string): Track {
  const row = asRecord(value)
  if (row?.provider !== 'qq' || typeof row.id !== 'string') return invalid(operation)
  try {
    return checkedTrack(row.id, row)
  } catch {
    return invalid(operation)
  }
}

function approvedMedia(value: unknown, operation: string) {
  if (typeof value !== 'string' || !value.startsWith('https://')) return invalid(operation)
  return mediaTarget(value, 'qq').href
}

export async function qqGatewaySource(credential: string, track: Track, quality?: PlaybackQuality): Promise<PlatformSource> {
  const operation = '/tracks/source'
  const candidates = quality ? qqQualityCandidates(quality) : [undefined]
  let unavailable: PlatformError | undefined
  for (const requested of candidates) {
    let result
    try {
      result = asRecord(await qqGatewayRequest(operation, { credential, trackKey: track.providerTrackKey, quality: requested }))
    } catch (error) {
      if (!(error instanceof PlatformError) || (error.code !== 'QQ_QUALITY_UNAVAILABLE' && error.code !== 'SOURCE_NOT_FOUND')) throw error
      unavailable = error
      continue
    }
    if (!result || typeof result.isPreview !== 'boolean') return invalid(operation)
    const url = approvedMedia(result.url, operation)
    if (result.backupUrls !== undefined && !Array.isArray(result.backupUrls)) return invalid(operation)
    const backupUrls = result.backupUrls?.slice(0, 2).map((value) => approvedMedia(value, operation))
    const maxExpiry = Date.now() + 120_000
    const upstreamExpiry = typeof result.expiresAt === 'string' ? Date.parse(result.expiresAt) : maxExpiry
    if (!Number.isFinite(upstreamExpiry) || upstreamExpiry <= Date.now()) throw new PlatformError(410, 'SOURCE_EXPIRED', 'QQ音乐音源已过期。')
    const clipLength = result.durationMs
    if (clipLength !== undefined && clipLength !== null && (typeof clipLength !== 'number' || !Number.isSafeInteger(clipLength) || clipLength <= 0)) return invalid(operation)
    if (result.isPreview && (typeof clipLength !== 'number' || (track.durationMs && clipLength >= track.durationMs))) return invalid(operation)
    const actualQuality = getQualityOption('qq', result.quality)?.id
    if (result.quality !== undefined && result.quality !== null && !actualQuality) return invalid(operation)
    if (requested && actualQuality && !qqQualityCandidates(requested).includes(actualQuality)) return invalid(operation)
    return {
      url, backupUrls, headers: {}, expiresAt: new Date(Math.min(maxExpiry, upstreamExpiry)).toISOString(),
      durationMs: typeof clipLength === 'number' ? clipLength : track.durationMs,
      quality: actualQuality, ...(result.isPreview ? { preview: true } : {}),
    }
  }
  throw unavailable ?? new PlatformError(404, 'SOURCE_NOT_FOUND', 'QQ音乐未返回可播放音源。')
}

function isTime(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

export async function qqGatewayLyrics(credential: string, trackKey: string): Promise<LyricsResult> {
  const operation = '/tracks/lyrics'
  const result = asRecord(await qqGatewayRequest(operation, { credential, trackKey }))
  if (!Array.isArray(result?.lines)) return invalid(operation)
  const lines = result.lines.map((value) => {
    const row = asRecord(value)
    if (!row || !isTime(row.time) || typeof row.text !== 'string' ||
        (row.duration !== undefined && !isTime(row.duration)) ||
        (row.translation !== undefined && typeof row.translation !== 'string') ||
        (row.romanization !== undefined && typeof row.romanization !== 'string') ||
        (row.words !== undefined && !Array.isArray(row.words))) return invalid(operation)
    const words = row.words?.map((entry) => {
      const word = asRecord(entry)
      if (!word || typeof word.text !== 'string' || !isTime(word.start) || !isTime(word.end) || word.end < word.start) return invalid(operation)
      return { text: word.text, start: word.start, end: word.end }
    })
    return { time: row.time, text: row.text, duration: row.duration, translation: row.translation, romanization: row.romanization, words }
  })
  return { lines: lines.sort((a, b) => a.time - b.time) }
}

export async function qqGatewayRecommendations(credential: string, requestId: string): Promise<RecommendationResult> {
  const operation = '/recommendations'
  const result = asRecord(await qqGatewayRequest(operation, { credential }))
  if (!Array.isArray(result?.sections)) return invalid(operation)
  const rows = result.sections.map(asRecord)
  const slots = [['vip', 12], ['private', 12], ['treasure', 18], ['trend', 18]] as const
  if (rows.length !== slots.length) return invalid(operation)
  const sections = slots.map(([key, limit]) => {
    const matches = rows.filter((candidate) => candidate?.key === key)
    const row = matches[0]
    if (matches.length !== 1 || !Array.isArray(row?.items)) return invalid(operation)
    const unique = new Map<string, Track>()
    for (const item of row.items) {
      const verified = track(item, operation)
      if (!unique.has(verified.id)) unique.set(verified.id, verified)
    }
    const items = [...unique.values()].slice(0, limit)
    if (!row.error) return { key, items }
    const stage = 'qq-recommend-' + key
    const error = new PlatformError(502, 'UPSTREAM_UNAVAILABLE', 'QQ音乐未能返回这个推荐栏目。')
    return { key, items, error: platformErrorBody(error, stage, requestId) }
  })
  if (sections.every((section) => section.error && !section.items.length)) {
    throw new PlatformError(502, 'UPSTREAM_UNAVAILABLE', 'QQ音乐未能返回推荐内容。')
  }
  return { sections }
}

export async function qqGatewayPlaylists(credential: string): Promise<RemoteList[]> {
  const operation = '/playlists'
  const result = asRecord(await qqGatewayRequest(operation, { credential }))
  if (!Array.isArray(result?.items)) return invalid(operation)
  const seen = new Set<string>()
  return result.items.map((value): RemoteList => {
    const row = asRecord(value)
    if (!row || row.provider !== 'qq' || typeof row.providerPlaylistId !== 'string' || !row.providerPlaylistId ||
        row.providerPlaylistId.length > 128 || seen.has(row.providerPlaylistId) ||
        (typeof row.providerOwnerUserId !== 'string' && row.providerOwnerUserId !== null) ||
        (typeof row.globalCollectionId !== 'string' && row.globalCollectionId !== null) ||
        typeof row.title !== 'string' || typeof row.description !== 'string' ||
        (typeof row.coverUrl !== 'string' && row.coverUrl !== null) ||
        typeof row.trackCount !== 'number' || !Number.isSafeInteger(row.trackCount) || row.trackCount < 0 ||
        typeof row.isFavorite !== 'boolean') return invalid(operation)
    seen.add(row.providerPlaylistId)
    return {
      provider: 'qq', providerPlaylistId: row.providerPlaylistId, providerOwnerUserId: row.providerOwnerUserId,
      globalCollectionId: row.globalCollectionId, title: row.title, description: row.description, coverUrl: row.coverUrl,
      trackCount: row.trackCount, isFavorite: row.isFavorite,
    }
  })
}

export async function qqGatewayPlaylistMembers(credential: string, list: RemoteList): Promise<PlaylistMember[]> {
  const operation = '/playlists/members'
  const limit = 500
  const members: PlaylistMember[] = []
  const pageSignatures = new Set<string>()
  let snapshot: { total: number; revision: string | undefined } | undefined
  for (;;) {
    const result = asRecord(await qqGatewayRequest(operation, { credential, playlistId: list.providerPlaylistId, offset: members.length, limit }))
    if (!result || !Array.isArray(result.items) || result.items.length > limit || typeof result.hasMore !== 'boolean' ||
        typeof result.total !== 'number' || !Number.isSafeInteger(result.total) || result.total < 0 || result.total !== list.trackCount ||
        (result.revision !== undefined && (typeof result.revision !== 'string' || !result.revision))) return invalid(operation)
    if (snapshot && (result.total !== snapshot.total || result.revision !== snapshot.revision)) return invalid(operation)
    snapshot = { total: result.total, revision: result.revision }
    const nextOffset = members.length + result.items.length
    if (nextOffset > result.total || result.hasMore !== (nextOffset < result.total) || (!result.items.length && result.hasMore)) return invalid(operation)
    const page = result.items.map((value): PlaylistMember => {
      const row = asRecord(value)
      if (!row || row.origin !== 'REMOTE' || (row.providerEntryId !== null && typeof row.providerEntryId !== 'string')) return invalid(operation)
      return { track: track(row.track, operation), providerEntryId: row.providerEntryId, origin: 'REMOTE' }
    })
    const signature = JSON.stringify(page.map((item) => [item.track.id, item.providerEntryId]))
    if (pageSignatures.has(signature)) return invalid(operation)
    pageSignatures.add(signature)
    members.push(...page)
    if (!result.hasMore) return members
  }
}
