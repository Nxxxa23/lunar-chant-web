import { cookieToJson, getGuid } from 'qqmusic-api-enhanced'
import type { PlatformSource, Track } from '@/shared/contracts'
import { qqQualityCandidates, type PlaybackQuality, type qualityOptions } from '@/shared/lib/playbackQuality'
import { trackPlaybackRequirement } from '@/shared/lib/trackContract'
import { mediaTarget } from '../music/media'
import { explicitPlaybackRestriction, sourceUnavailable } from './playbackErrors'
import { invalidQqResponse, qqRead } from './qqSdk'
import { PlatformError, reportPlatformFailure } from './request'

type QqQuality = typeof qualityOptions.qq[number]['id']
type Row = Record<string, unknown>
const formats: Record<Exclude<QqQuality, 'qq-hires'>, [string, string, string | number]> = {
  'qq-smooth': ['C400', 'm4a', 'size_96aac'],
  '128': ['M500', 'mp3', 'size_128mp3'],
  '320': ['M800', 'mp3', 'size_320mp3'],
  'qq-lossless': ['F000', 'flac', 'size_flac'],
  'qq-master': ['AI00', 'flac', 0],
  'qq-premium': ['Q000', 'flac', 1],
  'qq-atmos-51': ['Q001', 'flac', 2],
  'qq-atmos-71': ['Q003', 'ogg', 6],
  'qq-dolby': ['D004', 'mp4', 'size_dolby'],
  'qq-dts-x': ['DT03', 'mp4', 9],
}

function row(item: unknown): Row {
  return item && typeof item === 'object' ? item as Row : {}
}

function mediaUrls(path: string, sip: unknown) {
  const urls = new Set<string>()
  for (const domain of Array.isArray(sip) && sip.length ? sip : ['https://ws.stream.qqmusic.qq.com/']) {
    if (typeof domain !== 'string') continue
    const target = URL.parse(path, domain)
    if (!target) continue
    try { urls.add(mediaTarget(target.href, 'qq').href) } catch { continue }
    if (urls.size === 3) break
  }
  return [...urls]
}

function previewDuration(file: Row, duration: number | null) {
  for (const [begin, end] of [[file.b_30s, file.e_30s], [file.try_begin, file.try_end]]) {
    const ms = Number(end) - Number(begin)
    if (Number(begin) >= 0 && Number.isSafeInteger(ms) && ms > 0 && (!duration || ms < duration)) return ms
  }
}

function actualQuality(name: string, info: Row, file: Row, requested?: PlaybackQuality): QqQuality | undefined {
  // An ordinary FLAC or a master recording alone does not establish Hi-Res.
  if (requested === 'qq-hires' && name.endsWith('.flac') && Number(file.size_hires) > 0 && Number(info.size) === Number(file.size_hires) &&
      Number(file.hires_sample) > 44100 && Number(file.hires_bitdepth) >= 24) return 'qq-hires'
  return (Object.keys(formats) as (keyof typeof formats)[]).find(key => {
    const [prefix, ext] = formats[key]
    return name.startsWith(prefix) && name.endsWith('.' + ext)
  })
}

export async function sdkSource(cookie: string, track: Track, preference?: PlaybackQuality): Promise<PlatformSource> {
  const mid = track.providerTrackKey
  if (!/^[a-z0-9]+$/i.test(mid)) throw invalidQqResponse('qq-track-id')
  let detail: Row = {}
  try {
    detail = row((await qqRead(cookie, 'qq-song-detail', 'music.pf_song_detail_svr', 'get_song_detail_yqq', { song_mid: mid })).track_info)
  } catch (error) {
    if (!(error instanceof PlatformError) || ![502, 504].includes(error.status)) throw error
    reportPlatformFailure('qq-song-detail', error)
  }
  const file = row(detail.file)
  const media = file.media_mid || track.providerData.mediaMid
  const fileId = typeof media === 'string' && /^[a-z0-9]+$/i.test(media) ? media : mid + mid
  const durationMs = Number(detail.interval) > 0 ? Math.round(Number(detail.interval) * 1000) : track.durationMs
  const candidates = qqQualityCandidates(preference ?? 'qq-lossless')
  const filename = candidates.flatMap(quality => {
    if (!Object.hasOwn(formats, quality)) return []
    const [prefix, ext, key] = formats[quality as keyof typeof formats]
    const size = typeof key === 'number' ? row(file.size_new)[key] : file[key]
    if (size === 0 && quality !== '128' && !(quality === 'qq-lossless' && Number(file.size_hires) > 0)) return []
    return [prefix + fileId + '.' + ext]
  })
  if (!filename.length) throw sourceUnavailable('qq', trackPlaybackRequirement(track))
  const identity = cookieToJson(cookie)
  const data = await qqRead(cookie, 'qq-source', 'music.vkey.GetVkey', 'UrlGetVkey', {
    guid: identity.guid || getGuid(), uin: identity.uin || identity.qqmusic_uin || identity.wxuin || identity.musicid,
    filename, songmid: filename.map(() => mid), songtype: filename.map(() => 0), loginflag: 1, platform: '20', ctx: 0,
  })
  if (!Array.isArray(data.midurlinfo)) throw invalidQqResponse('qq-source')
  const available = new Map<PlaybackQuality, PlatformSource>()
  let preview: PlatformSource | undefined
  let restriction = explicitPlaybackRestriction('qq', data.msg ?? data.message)
  for (const entry of data.midurlinfo) {
    const info = row(entry)
    if (info.songmid && info.songmid !== mid) continue
    restriction ??= explicitPlaybackRestriction('qq', info.msg ?? info.message)
    if (typeof info.purl !== 'string' || !info.purl.trim()) continue
    const [url, ...backupUrls] = mediaUrls(info.purl, data.sip)
    if (!url) throw invalidQqResponse('qq-source-url')
    const name = new URL(url).pathname.split('/').pop() ?? ''
    const source = { url, backupUrls, headers: {}, durationMs, expiresAt: new Date(Date.now() + 120000).toISOString() }
    if (name.startsWith('RS02') || info.is_preview === 1 || info.is_preview === true) {
      const clip = previewDuration(file, durationMs)
      if (clip) preview = { ...source, preview: true, durationMs: clip }
      else restriction ??= new PlatformError(403, 'TRACK_ACCESS_RESTRICTED', 'QQ音乐只提供了试听片段，未返回有效的试听时长。')
      continue
    }
    const quality = actualQuality(name, info, file, preference)
    if (quality && candidates.includes(quality)) available.set(quality, { ...source, quality })
  }
  for (const quality of candidates) {
    const source = available.get(quality)
    if (source) return source
  }
  if (preview) return preview
  throw restriction ?? sourceUnavailable('qq', trackPlaybackRequirement(track))
}
