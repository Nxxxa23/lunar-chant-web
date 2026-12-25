import { platformFetch, rejectedPlatformCredential, upstreamFailure } from './request'
import crypto from 'node:crypto'
import type {
  KugouLyricsResult,
  RemotePlaylist,
  RemotePlaylistMutationResult,
  TimedLyricLine,
  Track,
} from '@/shared/types'

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) LunarChant/1.1.0'
const DEFAULT_QQ_UIN = '0'
const DEFAULT_GUID = '1429839143'

interface QqResponse {
  status: number
  body: unknown
  cookies: string[]
}

interface MidUrlInfo {
  songmid?: string
  purl?: string
  filename?: string
  vkey?: string
}

export async function searchQqTracks(keyword: string, cookie: string, page = 1, limit = 30): Promise<Track[]> {
  const trimmedKeyword = keyword.trim()

  if (!trimmedKeyword) {
    return []
  }

  const response = await qqGet('https://c.y.qq.com/soso/fcgi-bin/client_search_cp', {
    format: 'json',
    outCharset: 'utf-8',
    ct: '24',
    qqmusic_ver: '1298',
    remoteplace: 'txt.yqq.song',
    t: '0',
    aggr: '1',
    cr: '1',
    lossless: '0',
    flag_qc: '0',
    platform: 'yqq.json',
    w: trimmedKeyword,
    n: String(limit),
    p: String(page),
    catZhida: '1',
  }, cookie, 'https://y.qq.com/portal/search.html')

  return normalizeQqTracks(response.body)
}

export async function getQqDailyRecommend(cookie: string): Promise<Track[]> {
  const payload = {
    comm: createQqComm(cookie),
    recommend: {
      method: 'get_recommend',
      module: 'music.web_srf_svr',
      param: {
        page: 0,
        num: 30,
        uin: 0,
        login: 0,
      },
    },
  }

  try {
    const response = await qqMusicuRequest(payload, cookie)
    return normalizeQqTracks(response.body)
  } catch {
    return searchQqTracks('流行', cookie)
  }
}

export async function getQqMoreSongs(cookie: string): Promise<Track[]> {
  const payload = {
    comm: createQqComm(cookie),
    new_song: {
      module: 'newsong.NewSongServer',
      method: 'get_new_song_info',
      param: {
        type: 5,
        num: 36,
      },
    },
  }

  try {
    const response = await qqMusicuRequest(payload, cookie)
    return normalizeQqTracks(response.body)
  } catch {
    return searchQqTracks('新歌', cookie)
  }
}

export async function resolveQqTrack(track: Track, cookie: string): Promise<Track> {
  const songMid = getQqSongMid(track)
  const songId = track.qqSongId ?? ''

  if (!songMid && !songId) {
    throw new Error('当前 QQ 音乐歌曲缺少 songmid/songid，无法解析播放地址。')
  }

  const playUrl = await resolveQqAudioUrl(songMid || songId, cookie, track.qqMediaMid)

  if (!playUrl) {
    throw new Error('QQ 音乐没有返回可播放地址，可能是版权限制、VIP 限制或登录态失效。')
  }

  return {
    ...track,
    source: 'qq',
    qqSongMid: songMid || undefined,
    qqSongId: songId || undefined,
    audioUrl: playUrl,
    updatedAt: new Date().toISOString(),
  }
}

export async function getQqLyrics(track: Track, cookie: string): Promise<KugouLyricsResult | null> {
  const songMid = getQqSongMid(track)
  const songId = track.qqSongId ?? ''

  if (!songMid && !songId) {
    return null
  }

  const response = await qqGet('https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg', {
    format: 'json',
    outCharset: 'utf-8',
    pcachetime: Date.now().toString(),
    loginUin: resolveQqUin(cookie),
    songmid: songMid,
    songid: songId,
  }, cookie, 'https://y.qq.com/portal/player.html')
  const root = asRecord(response.body)
  const lyricText = decodeMaybeBase64(firstString(root.lyric, asRecord(root.response).lyric))

  if (lyricText.trim()) {
    return {
      kind: 'krc',
      raw: lyricText,
      lines: parseQqLrcText(lyricText),
    }
  }

  const fallback = await getQqLyricFromMusicu(songMid, songId, cookie)

  if (!fallback.trim()) {
    return null
  }

  return {
    kind: 'krc',
    raw: fallback,
    lines: parseQqLrcText(fallback),
  }
}

export async function getQqUserPlaylists(cookie: string, fallbackUserId?: string): Promise<RemotePlaylist[]> {
  const ownerUserId = fallbackUserId?.trim() || resolveQqUin(cookie) || createQqFallbackUserId(cookie)
  const response = await qqGet('https://c6.y.qq.com/rsc/fcgi-bin/fcg_get_profile_homepage.fcg', {
    _: Date.now().toString(),
    cv: '4747474',
    ct: '24',
    format: 'json',
    inCharset: 'utf-8',
    outCharset: 'utf-8',
    notice: '0',
    platform: 'yqq.json',
    needNewCode: '0',
    uin: ownerUserId.replace(/^o/, ''),
    g_tk_new_20200303: '0',
    g_tk: '0',
    cid: '205360838',
    userid: ownerUserId.replace(/^o/, ''),
    reqfrom: '1',
    reqtype: '0',
    hostUin: '0',
    loginUin: ownerUserId.replace(/^o/, ''),
  }, cookie, `https://y.qq.com/portal/profile.html?uin=${ownerUserId}`)
  const playlists = normalizeQqPlaylists(response.body, ownerUserId)

  return Promise.all(
    playlists.map(async (playlist) => ({
      ...playlist,
      tracks: await getQqPlaylistTracks(playlist.listId, cookie),
    })),
  )
}

export function createQqRemotePlaylist(): Promise<RemotePlaylistMutationResult> {
  return Promise.reject(new Error('QQ 音乐歌单当前只读，不支持从本地新建或修改远程歌单。'))
}

export function deleteQqRemotePlaylist(): Promise<RemotePlaylistMutationResult> {
  return Promise.reject(new Error('QQ 音乐歌单当前只读，不支持从本地删除远程歌单。'))
}

export function addQqRemotePlaylistTracks(): Promise<RemotePlaylistMutationResult> {
  return Promise.reject(new Error('QQ 音乐歌单当前只读，爱心收藏只会保存到本地收藏状态。'))
}

export function removeQqRemotePlaylistTracks(): Promise<RemotePlaylistMutationResult> {
  return Promise.reject(new Error('QQ 音乐歌单当前只读，爱心取消只会保存到本地收藏状态。'))
}

async function resolveQqAudioUrl(songMid: string, cookie: string, mediaId?: string) {
  const qualityCandidates = ['320', '128', 'm4a']

  for (const quality of qualityCandidates) {
    const fileType = getQqFileType(quality)
    const filename = `${fileType.prefix}${songMid}${mediaId || songMid}${fileType.suffix}`
    const payload = {
      req_0: {
        module: 'vkey.GetVkeyServer',
        method: 'CgiGetVkey',
        param: {
          filename: [filename],
          guid: DEFAULT_GUID,
          songmid: [songMid],
          songtype: [0],
          uin: resolveQqUin(cookie),
          loginflag: 1,
          platform: '20',
          ...pickCookieValue(cookie, 'qqmusic_key') ? { authst: pickCookieValue(cookie, 'qqmusic_key') } : {},
        },
      },
      loginUin: resolveQqUin(cookie),
      comm: createQqComm(cookie),
    }
    const response = await qqMusicuRequest(payload, cookie)
    const root = asRecord(response.body)
    const reqData = asRecord(asRecord(root.req_0).data)
    const domain = pickPlayableDomain(reqData.sip)
    const midurlinfo = Array.isArray(reqData.midurlinfo) ? reqData.midurlinfo : []
    const info = midurlinfo.map(asRecord).find((item) => item.songmid === songMid) ?? asRecord(midurlinfo[0])
    const url = buildPlayUrl(domain, info as MidUrlInfo)

    if (url) {
      return url
    }
  }

  return ''
}

async function getQqLyricFromMusicu(songMid: string, songId: string, cookie: string) {
  const response = await qqMusicuRequest({
    req_0: {
      module: 'music.musichallSong.PlayLyricInfo',
      method: 'GetPlayLyricInfo',
      param: {
        songMID: songMid,
        songID: Number(songId || 0),
        trans_t: 0,
        roma_t: 0,
        qrc_t: 0,
        crypt: 1,
        lrc_t: 0,
        interval: 0,
      },
    },
    loginUin: resolveQqUin(cookie),
    comm: createQqComm(cookie),
  }, cookie)
  const root = asRecord(response.body)
  const data = asRecord(asRecord(root.req_0).data)

  return decodeMaybeBase64(firstString(data.lyric, data.lrc))
}

async function getQqPlaylistTracks(playlistId: string, cookie: string): Promise<RemotePlaylist['tracks']> {
  try {
    const response = await qqGet('https://c.y.qq.com/qzone/fcg-bin/fcg_ucc_getcdinfo_byids_cp.fcg', {
      type: '1',
      json: '1',
      utf8: '1',
      onlysong: '0',
      disstid: playlistId,
      format: 'json',
      g_tk: '0',
      loginUin: resolveQqUin(cookie),
      hostUin: '0',
      inCharset: 'utf8',
      outCharset: 'utf-8',
      notice: '0',
      platform: 'yqq.json',
      needNewCode: '0',
    }, cookie, `https://y.qq.com/n/ryqq/playlist/${playlistId}`)

    return normalizeQqTracks(response.body).map((track) => ({
      id: track.id,
      source: 'qq',
      title: track.title,
      artist: track.artist,
      album: track.album,
      duration: track.duration,
      coverUrl: track.coverUrl,
      qqSongMid: track.qqSongMid,
      qqSongId: track.qqSongId,
      qqMediaMid: track.qqMediaMid,
    }))
  } catch (error) {
    console.warn('[auralis:qq-playlist-tracks-failed]')
    return []
  }
}

async function qqGet(url: string, params: Record<string, string>, cookie?: string, referer = 'https://y.qq.com/') {
  const nextUrl = new URL(url)
  Object.entries(params).forEach(([key, value]) => nextUrl.searchParams.set(key, value))

  const response = await platformFetch(nextUrl, {
    headers: {
      Accept: 'application/json, text/plain, */*',
      Referer: referer,
      'User-Agent': USER_AGENT,
      ...(cookie ? { Cookie: cookie } : {}),
    },
  })
  const text = await response.text()
  const body = parseJsonp(text)

  if (!response.ok) {
    if (cookie && response.status === 401) throw rejectedPlatformCredential()
    throw upstreamFailure(response.status)
  }

  return {
    status: response.status,
    body,
    cookies: readSetCookies(response.headers),
  }
}

async function qqMusicuRequest(payload: Record<string, unknown>, cookie?: string): Promise<QqResponse> {
  const url = new URL('https://u.y.qq.com/cgi-bin/musicu.fcg')
  url.searchParams.set('format', 'json')
  url.searchParams.set('data', JSON.stringify(payload))

  const response = await platformFetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Referer: 'https://y.qq.com/portal/player.html',
      Origin: 'https://y.qq.com',
      'User-Agent': USER_AGENT,
      ...(cookie ? { Cookie: cookie } : {}),
    },
  })
  const body = parseJson(await response.text())

  if (!response.ok) {
    if (cookie && response.status === 401) throw rejectedPlatformCredential()
    throw upstreamFailure(response.status)
  }

  return {
    status: response.status,
    body,
    cookies: readSetCookies(response.headers),
  }
}

function normalizeQqTracks(body: unknown): Track[] {
  const songs = findFirstArray(body, ['song', 'songs', 'list', 'data', 'items', 'tracks', 'songlist', 'songList']) ?? []
  const tracks = songs
    .map(normalizeQqSong)
    .filter((track): track is Track => Boolean(track))

  return dedupeTracks(tracks)
}

function normalizeQqSong(value: unknown): Track | null {
  const song = asRecord(value)
  const nestedSong = asRecord(song.song_info ?? song.songInfo)
  const source = Object.keys(nestedSong).length > 0 ? nestedSong : song
  const songMid = firstString(source.songmid, source.songMid, source.mid, source.strMediaMid, source.media_mid, source.mediaMid)
  const songId = firstString(source.songid, source.songId, source.id)
  const nestedAlbum = asRecord(source.album)
  const albumMid = firstString(nestedAlbum.mid, source.albummid, source.albumMid)
  const id = songMid || songId

  if (!id) {
    return null
  }

  const now = new Date().toISOString()

  return {
    id: `qq:${id}`,
    source: 'qq',
    title: firstString(source.songname, source.songName, source.name, source.title) || '未知歌曲',
    artist: pickQqArtist(source),
    album: firstString(nestedAlbum.name, source.albumname, source.albumName) || '未知专辑',
    duration: firstNumber(source.interval, source.duration) ?? 0,
    audioUrl: '',
    coverUrl: pickQqCoverUrl(source, albumMid, songMid),
    format: 'mp3',
    qqSongMid: songMid || undefined,
    qqSongId: songId || undefined,
    qqMediaMid: firstString(source.strMediaMid, source.media_mid, source.mediaMid) || songMid || undefined,
    createdAt: now,
    updatedAt: now,
  }
}

function normalizeQqPlaylists(body: unknown, ownerUserId: string): Omit<RemotePlaylist, 'tracks'>[] {
  const playlists = findFirstArray(body, ['disslist', 'songlist', 'list', 'playlists', 'data', 'mymusic']) ?? []

  return playlists
    .map((value): Omit<RemotePlaylist, 'tracks'> | null => {
      const playlist = asRecord(value)
      const listId = firstString(playlist.dissid, playlist.tid, playlist.id, playlist.dirid)

      if (!listId) {
        return null
      }

      return {
        id: `qq-playlist:${listId}`,
        provider: 'qq' as const,
        title: firstString(playlist.dissname, playlist.name, playlist.title, playlist.dirname) || 'QQ 音乐歌单',
        description: firstString(playlist.desc, playlist.description) || '从 QQ 音乐同步的只读歌单',
        coverUrl: firstString(playlist.logo, playlist.picurl, playlist.cover, playlist.coverUrl),
        listId,
        globalCollectionId: null,
        ownerUserId,
      }
    })
    .filter((playlist): playlist is Omit<RemotePlaylist, 'tracks'> => Boolean(playlist))
}

function parseQqLrcText(lrcText: string): TimedLyricLine[] {
  if (!lrcText.trim()) {
    return []
  }

  return lrcText
    .split(/\r?\n/)
    .flatMap((line) => parseQqLrcLine(line))
    .sort((a, b) => a.time - b.time)
}

function parseQqLrcLine(line: string): TimedLyricLine[] {
  const matches = [...line.matchAll(/\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?]/g)]
  const text = line.replace(/\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?]/g, '').trim()

  if (matches.length === 0 || !text) {
    return []
  }

  return matches.map((match) => ({
    time: Number(match[1]) * 60 + Number(match[2]) + Number((match[3] ?? '0').padEnd(3, '0')) / 1000,
    text,
  }))
}

function pickQqArtist(song: Record<string, unknown>) {
  const singers = Array.isArray(song.singer) ? song.singer : Array.isArray(song.singers) ? song.singers : []
  const names = singers
    .map((singer) => firstString(asRecord(singer).name, asRecord(singer).singerName))
    .filter((name): name is string => Boolean(name))

  return names.join(' / ') || firstString(song.singername, song.artist, song.artistName) || '未知歌手'
}

function pickQqCoverUrl(song: Record<string, unknown>, albumMid: string, songMid: string) {
  const directCover = firstString(song.pic, song.picurl, song.cover, song.coverUrl, asRecord(song.album).pmid)

  if (directCover?.startsWith('http')) {
    return directCover
  }

  if (albumMid) {
    return `https://y.qq.com/music/photo_new/T002R300x300M000${albumMid}.jpg`
  }

  if (songMid) {
    return `https://y.qq.com/music/photo_new/T002R300x300M000${songMid}.jpg`
  }

  return null
}

function createQqComm(cookie?: string) {
  const uin = resolveQqUin(cookie)

  return {
    uin,
    format: 'json',
    ct: 24,
    cv: 0,
  }
}

function resolveQqUin(cookie?: string) {
  const rawUin = pickCookieValue(cookie ?? '', 'uin') || pickCookieValue(cookie ?? '', 'qqmusic_uin') || DEFAULT_QQ_UIN
  return rawUin.replace(/^o/, '') || DEFAULT_QQ_UIN
}

function createQqFallbackUserId(cookie: string) {
  return `qq-cookie-${crypto.createHash('sha256').update(cookie).digest('hex').slice(0, 16)}`
}

function getQqSongMid(track: Track) {
  return track.qqSongMid ?? track.qqMediaMid ?? (track.source === 'qq' ? track.id.replace(/^qq:/, '') : '')
}

function getQqFileType(quality: string) {
  if (quality === '320') {
    return { prefix: 'M800', suffix: '.mp3' }
  }

  if (quality === 'm4a') {
    return { prefix: 'C400', suffix: '.m4a' }
  }

  return { prefix: 'M500', suffix: '.mp3' }
}

function pickPlayableDomain(sip: unknown) {
  if (!Array.isArray(sip)) {
    return ''
  }

  const urls = sip.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
  return urls.find((url) => !url.startsWith('http://ws')) || urls.find((url) => url.startsWith('https://')) || urls[0] || ''
}

function buildPlayUrl(domain: string, info: MidUrlInfo) {
  if (!domain) {
    return ''
  }

  if (info.purl) {
    return joinUrl(domain, info.purl)
  }

  if (info.vkey && info.filename) {
    return `${joinUrl(domain, info.filename)}?vkey=${info.vkey}&guid=${DEFAULT_GUID}&fromtag=66`
  }

  return ''
}

function joinUrl(domain: string, path: string) {
  if (domain.endsWith('/') && path.startsWith('/')) {
    return `${domain}${path.slice(1)}`
  }

  if (!domain.endsWith('/') && !path.startsWith('/')) {
    return `${domain}/${path}`
  }

  return `${domain}${path}`
}

function decodeMaybeBase64(value: string | undefined) {
  if (!value) {
    return ''
  }

  if (/^\s*\[/.test(value) || value.includes('\n')) {
    return value
  }

  try {
    return Buffer.from(value, 'base64').toString('utf8')
  } catch {
    return value
  }
}

function parseJson(text: string) {
  if (!text.trim()) {
    return null
  }

  try {
    return JSON.parse(text) as unknown
  } catch {
    return text
  }
}

function parseJsonp(text: string) {
  const trimmedText = text.trim()
  const jsonpMatch = trimmedText.match(/^[^(]+\(([\s\S]*)\)\s*;?$/)
  return parseJson(jsonpMatch?.[1] ?? trimmedText)
}

function findFirstArray(value: unknown, preferredKeys: string[]): unknown[] | null {
  const record = asRecord(value)

  for (const key of preferredKeys) {
    const nextValue = record[key]

    if (Array.isArray(nextValue)) {
      return nextValue
    }

    const nestedArray = findFirstArrayInRecord(asRecord(nextValue), preferredKeys)

    if (nestedArray) {
      return nestedArray
    }
  }

  return findFirstArrayInRecord(record, preferredKeys)
}

function findFirstArrayInRecord(record: Record<string, unknown>, preferredKeys: string[]): unknown[] | null {
  for (const key of preferredKeys) {
    const value = record[key]

    if (Array.isArray(value)) {
      return value
    }
  }

  for (const value of Object.values(record)) {
    if (Array.isArray(value)) {
      return value
    }

    if (typeof value === 'object' && value !== null) {
      const nested = findFirstArrayInRecord(value as Record<string, unknown>, preferredKeys)

      if (nested) {
        return nested
      }
    }
  }

  return null
}

function dedupeTracks(tracks: Track[]) {
  const seen = new Set<string>()

  return tracks.filter((track) => {
    const key = track.qqSongMid ?? track.qqSongId ?? track.id

    if (seen.has(key)) {
      return false
    }

    seen.add(key)
    return true
  })
}

function firstString(...values: unknown[]) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) {
      return value.trim()
    }

    if (typeof value === 'number') {
      return String(value)
    }
  }

  return ''
}

function firstNumber(...values: unknown[]) {
  for (const value of values) {
    if (typeof value === 'number' && Number.isFinite(value)) {
      return value
    }

    if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) {
      return Number(value)
    }
  }

  return null
}

function pickCookieValue(cookieText: string, name: string) {
  const match = cookieText.match(new RegExp(`(?:^|;\\s*)${escapeRegExp(name)}=([^;]+)`))
  return match?.[1] ?? ''
}

function readSetCookies(headers: Headers) {
  const getSetCookie = (headers as Headers & { getSetCookie?: () => string[] }).getSetCookie

  if (getSetCookie) {
    return getSetCookie.call(headers)
  }

  const cookie = headers.get('set-cookie')
  return cookie ? cookie.split(/,(?=\s*[a-zA-Z_]+=)/) : []
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
}
