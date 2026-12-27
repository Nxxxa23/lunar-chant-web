import type { RemoteList } from '@/shared/contracts'
import type { PlaybackQuality } from '@/shared/lib/playbackQuality'
import { trackId } from '@/shared/lib/trackContract'
import { qqCall, qqRead, sdkSession, invalidQqResponse } from './qqSdk'
import { cookieToJson, getSearchId, requestCgi } from 'qqmusic-api-enhanced'
import { PlatformError, platformFetch, rejectedPlatformCredential, reportPlatformFailure, upstreamFailure } from './request'
import crypto from 'node:crypto'
import type {
  KugouLyricsResult,
  RemotePlaylist,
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
  const result = await getQqSearchPage(keyword, page, limit, cookie)
  return result.tracks.filter((track): track is Track => track !== null)
}

interface QqSearchRows {
  list: unknown[]
  total: number
  hasMore: boolean
  suggestions?: boolean
}

async function sdkSearch(query: string, page: number, limit: number, cookie: string): Promise<QqSearchRows> {
  const operation = 'qq-search'
  const data = await qqCall(operation, () => requestCgi<Record<string, unknown>>(
    'music.search.SearchCgiService', 'DoSearchForQQMusicMobile', {
      query, search_type: 0, num_per_page: limit, page_num: page, search_id: getSearchId(), highlight: 0,
    }, { platform: 'desktop', cookie },
  ))
  if (cookie && data.code === 1000) return sdkSearch(query, page, limit, '')
  assertQqSuccess(data, 200, operation)
  const meta = asRecord(data.meta)
  const list = asRecord(data.body).item_song
  const total = firstNumber(meta.sum)
  if (!Array.isArray(list) || total === null || !Number.isSafeInteger(total) || total < 0) throw invalidQqResponse(operation)
  // QQ sometimes returns code 0 and a filtered empty page even for common queries.
  const filter = firstNumber(meta.is_filter)
  if (!list.length && filter !== null && filter < 0) {
    if (page > 1) throw invalidQqResponse(operation, filter)
    return searchSuggestions(query)
  }
  const nextPage = firstNumber(meta.nextpage)
  // Some responses omit nextpage and cap the reported total at 600.
  const hasMore = list.length > 0 && (nextPage === null ? page * limit < total || total === 600 : nextPage > page)
  return { list, total, hasMore }
}

async function searchSuggestions(keyword: string): Promise<QqSearchRows> {
  const operation = 'qq-search-suggestions'
  const { body, status } = await qqGet('https://c.y.qq.com/splcloud/fcgi-bin/smartbox_new.fcg', {
    format: 'json', key: keyword,
  }, '', 'https://y.qq.com/', operation)
  const root = asRecord(body)
  assertQqSuccess(root, status, operation)
  const rows = asRecord(asRecord(root.data).song).itemlist
  if (!Array.isArray(rows)) throw invalidQqResponse(operation)
  const list = rows.map((value) => {
    const row = asRecord(value)
    return { ...row, singername: row.singer }
  })
  return { list, total: list.length, hasMore: false, suggestions: true }
}

export async function getQqSearchPage(keyword: string, page: number, limit: number, cookie = '') {
  const query = keyword.trim()
  if (!query) return { tracks: [], total: 0, hasMore: false }

  const { list, total, hasMore, suggestions } = await sdkSearch(query, page, limit, cookie).catch(async (error) => {
    // Suggestions are a single page. Never append them to an existing search.
    if (page !== 1 || !(error instanceof PlatformError) || error.code !== 'UPSTREAM_UNAVAILABLE' ||
        error.details?.operation !== 'qq-search' || (error.details.upstreamStatus ?? 502) < 500) throw error
    const matches = await searchSuggestions(query)
    if (!matches.list.length) throw error
    return matches
  })
  const incompleteIds = list.flatMap((value) => {
    const source = qqSongRecord(value)
    const id = firstNumber(source.songid, source.songId, source.id)
    return (suggestions || !qqSongMid(source)) && id !== null && Number.isSafeInteger(id) && id > 0 ? [id] : []
  })
  let details = new Map<number, Record<string, unknown>>()
  if (incompleteIds.length) {
    try {
      details = await getQqSongDetails([...new Set(incompleteIds)])
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') throw error
      reportPlatformFailure('qq-search-track-details', error)
    }
  }

  const tracks = list.map((value) => {
    const source = qqSongRecord(value)
    const id = firstNumber(source.songid, source.songId, source.id)
    const detail = id === null ? undefined : details.get(id)
    return normalizeQqSong(detail ? { ...source, ...detail } : source)
  })
  const unmapped = tracks.filter((track) => track === null).length
  if (unmapped && unmapped === tracks.length) throw qqResponseError(200, 'qq-search-track-identity')
  if (unmapped) {
    reportPlatformFailure('qq-search-track-identity', new PlatformError(502, 'QQ_TRACK_IDENTITY_MISSING', '部分QQ音乐曲目缺少歌曲标识', {
      provider: 'qq', operation: 'qq-search-track-identity', upstreamStatus: 200, upstreamMessage: unmapped + '/' + tracks.length,
    }))
  }
  return { tracks, total, hasMore }
}

async function getQqSongDetails(ids: number[]) {
  const operation = 'qq-search-track-details'
  const { data, status } = await qqMusicuRead(operation, 'music.trackInfo.UniformRuleCtrl', 'CgiGetTrackInfo', {
    ids, ctx: 0, client: 1, types: ids.map(() => 0), modify_stamp: ids.map(() => 0),
  })
  if (!Array.isArray(data.tracks)) throw qqResponseError(status, operation)
  const byId = new Map<number, Record<string, unknown>>()
  for (const value of data.tracks) {
    const track = asRecord(value)
    const id = firstNumber(track.id)
    if (id !== null && qqSongMid(track)) byId.set(id, track)
  }
  return byId
}

async function qqMusicuRead(operation: string, module: string, method: string, param: Record<string, unknown>, cookie = '') {
  const response = await platformFetch('https://u.y.qq.com/cgi-bin/musicu.fcg', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Referer: 'https://y.qq.com/',
      'User-Agent': USER_AGENT,
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: JSON.stringify({
      comm: { ...createQqComm(cookie), uin: cookie ? resolveQqUin(cookie) : 0 },
      req_0: { module, method, param },
    }),
  })
  if (cookie && response.status === 401) throw rejectedPlatformCredential()
  const root = asRecord(parseJson(await response.text()))
  assertQqSuccess(root, response.status, operation)
  const result = asRecord(root.req_0)
  assertQqSuccess(result, response.status, operation)
  return { data: asRecord(result.data), status: response.status }
}

function qqResponseError(upstreamStatus: number, operation: string, upstreamCode?: number, upstreamSubcode?: number) {
  return upstreamFailure(upstreamStatus, { provider: 'qq', operation, upstreamStatus, upstreamCode, upstreamSubcode })
}

function assertQqSuccess(root: Record<string, unknown>, status: number, operation: string) {
  const code = firstNumber(root.code)
  const subcode = firstNumber(root.subcode)
  if (status < 200 || status >= 300 || code !== 0 || (subcode !== null && subcode !== 0)) {
    throw qqResponseError(status, operation, code ?? undefined, subcode ?? undefined)
  }
}

function normalizeQqPublicTracks(rows: unknown, status: number, operation: string) {
  if (!Array.isArray(rows)) throw qqResponseError(status, operation)
  const tracks = rows.map(normalizeQqSong).filter((track): track is Track => track !== null)
  if (rows.length && !tracks.length) throw qqResponseError(status, operation)
  return tracks
}

export async function getQqNewSongs(): Promise<Track[]> {
  const operation = 'qq-recommend-new-songs'
  const { data, status } = await qqMusicuRead(operation, 'newsong.NewSongServer', 'get_new_song_info', { type: 5 })
  return normalizeQqPublicTracks(data.songlist, status, operation)
}

export async function getQqPersonalSongs(cookie: string, section: 'vip' | 'private') {
  const daily = section === 'vip'
  const operation = daily ? 'qq-daily' : 'qq-radio'
  const data = daily
    ? await qqRead(cookie, operation, 'music.srfDissInfo.aiDissInfo', 'uniform_get_Dissinfo', {
      dirid: 202, optype: 3, tag: 1, userinfo: 0, pic_dpi: 300,
    })
    : await qqRead(cookie, operation, 'music.radioProxy.MbTrackRadioSvr', 'get_radio_track', {
      id: 99, firstplay: 1, num: 15,
    })
  return normalizeQqPublicTracks(daily ? data.songlist : data.tracks, 200, operation)
}

export async function getQqRisingSongs(limit: number): Promise<Track[]> {
  const operation = 'qq-recommend-rising-chart'
  const { data, status } = await qqMusicuRead(operation, 'musicToplist.ToplistInfoServer', 'GetDetail', {
    topid: 62, offset: 0, num: limit, period: '',
  })
  if (asRecord(data.data).title !== '飙升榜') throw qqResponseError(status, operation)
  return normalizeQqPublicTracks(data.songInfoList, status, operation)
}

export async function resolveQqTrack(track: Track, cookie: string, quality?: PlaybackQuality): Promise<Track> {
  const songMid = getQqSongMid(track)
  const songId = track.qqSongId ?? ''

  if (!songMid && !songId) {
    throw new Error('当前 QQ 音乐歌曲缺少 songmid/songid，无法解析播放地址。')
  }

  const source = await resolveQqAudioUrl(songMid || songId, cookie, track.qqMediaMid, quality)

  if (!source) {
    throw new PlatformError(404, 'SOURCE_NOT_FOUND', 'QQ音乐未返回可播放音源。')
  }

  return {
    ...track,
    source: 'qq',
    qqSongMid: songMid || undefined,
    qqSongId: songId || undefined,
    audioUrl: source.url,
    resolvedQuality: source.quality,
    updatedAt: new Date().toISOString(),
  }
}

export async function getQqLyrics(track: Track, cookie: string): Promise<KugouLyricsResult | null> {
  const songMid = getQqSongMid(track)
  const songId = track.qqSongId ?? ''

  if (!songMid && !songId) {
    return null
  }

  const operation = 'qq-lyrics'
  const response = await qqGet('https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg', {
    format: 'json',
    outCharset: 'utf-8',
    pcachetime: Date.now().toString(),
    loginUin: resolveQqUin(cookie),
    songmid: songMid,
    songid: songId,
  }, cookie, 'https://y.qq.com/portal/player.html', operation)
  const root = asRecord(response.body)
  assertQqSuccess(root, response.status, operation)
  const data = 'lyric' in root ? root : asRecord(root.response)
  if (typeof data.lyric !== 'string') throw qqResponseError(response.status, operation)
  if (!data.lyric.trim()) return null

  const raw = decodeQqLrc(data.lyric)
  if (!raw) {
    throw new PlatformError(502, 'PLATFORM_INVALID_RESPONSE', 'QQ音乐未返回可识别的歌词', {
      provider: 'qq', operation, upstreamStatus: response.status,
    })
  }
  const translations = qqLyricAssist(data.trans)
  const romanizations = qqLyricAssist(data.roma)
  const lines = parseQqLrcText(raw).map((line) => ({
    ...line,
    ...(translations.has(line.time) ? { translation: translations.get(line.time) } : {}),
    ...(romanizations.has(line.time) ? { romanization: romanizations.get(line.time) } : {}),
  }))
  return { kind: 'krc', raw, lines }
}

export async function getQqUserPlaylists(cookie: string, fallbackUserId?: string): Promise<RemoteList[]> {
  const session = sdkSession(cookie)
  if (session) {
    if (!fallbackUserId) throw invalidQqResponse('qq-playlist-owner')
    return getSdkPlaylists(session, fallbackUserId)
  }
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
  return normalizeQqPlaylists(response.body, ownerUserId)
}

async function resolveQqAudioUrl(songMid: string, cookie: string, mediaId?: string, preferredQuality?: PlaybackQuality) {
  const operation = 'qq-source'
  const qualityCandidates = preferredQuality === 'qq-smooth' ? ['m4a'] : preferredQuality === '128' ? ['128', 'm4a'] : ['320', '128', 'm4a']
  let foundPreview = false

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
    const response = await qqMusicuRequest(payload, cookie, operation)
    const root = asRecord(response.body)
    assertQqSuccess(root, response.status, operation)
    const result = asRecord(root.req_0)
    assertQqSuccess(result, response.status, operation)
    const reqData = asRecord(result.data)
    const domain = pickPlayableDomain(reqData.sip)
    if (!Array.isArray(reqData.midurlinfo)) throw qqResponseError(response.status, operation)
    const midurlinfo = reqData.midurlinfo
    const entries = midurlinfo.map(asRecord)
    const info = entries.find((item) => item.songmid === songMid) ??
      (entries.length === 1 && !entries[0].songmid ? entries[0] : undefined)
    const url = info ? buildPlayUrl(domain, info as MidUrlInfo) : ''

    if (url) {
      const pathname = URL.parse(url)?.pathname ?? ''
      const file = pathname.split('/').at(-1) ?? ''
      if (/^RS02/i.test(file)) {
        foundPreview = true
        continue
      }
      const actualQuality = file.startsWith('M800') && file.endsWith('.mp3') ? '320' as const :
        file.startsWith('M500') && file.endsWith('.mp3') ? '128' as const :
        file.startsWith('C400') && file.endsWith('.m4a') ? 'qq-smooth' as const : undefined
      if (preferredQuality === '128' && actualQuality === '320') continue
      return { url, quality: actualQuality }
    }
  }

  if (foundPreview) {
    throw new PlatformError(403, 'TRACK_ACCESS_RESTRICTED', 'QQ音乐本次只返回试听音源，无法完整播放。', {
      provider: 'qq', operation,
    })
  }
  return null
}

export async function getQqPlaylistTracks(playlistId: string, cookie: string): Promise<RemotePlaylist['tracks']> {
  const session = sdkSession(cookie)
  const liked = session && playlistId === 'liked'
  const disstid = liked ? 0 : Number(playlistId)
  if (!liked && (!/^[1-9]\d*$/.test(playlistId) || !Number.isSafeInteger(disstid))) {
    throw new PlatformError(400, 'INVALID_PLAYLIST', 'QQ音乐歌单标识无效')
  }
  const operation = 'qq-playlist-members'
  const tracks: RemotePlaylist['tracks'] = []
  const pages = new Set<string>()
  let snapshot: { total: number; revision: string } | undefined
  for (;;) {
    const params = {
      disstid, dirid: liked ? 201 : 0, tag: liked ? 1 : 0, song_begin: tracks.length, song_num: 500, userinfo: 0, orderlist: 1, onlysonglist: 1,
      ...(liked ? { enc_host_uin: cookieToJson(session).euin || cookieToJson(session).encryptUin } : {}),
    }
    const { data, status } = session
      ? { data: await qqRead(session, operation, 'music.srfDissInfo.DissInfo', 'CgiGetDiss', params), status: 200 }
      : await qqMusicuRead(operation, 'music.srfDissInfo.DissInfo', 'CgiGetDiss', params, cookie)
    assertQqSuccess(data, status, operation)
    const total = firstNumber(data.total_song_num)
    const hasMore = firstNumber(data.hasmore)
    const count = firstNumber(data.songlist_size, session && Array.isArray(data.songlist) ? data.songlist.length : undefined)
    const songs = data.songlist
    if (total === null || !Number.isSafeInteger(total) || total < 0 ||
        !Array.isArray(songs) || count !== songs.length || (hasMore !== 0 && hasMore !== 1)) {
      throw qqResponseError(status, operation)
    }
    const directory = asRecord(data.dirinfo)
    const revision = JSON.stringify([firstNumber(directory.mtime), firstNumber(directory.song_update_time)])
    if (snapshot && (snapshot.total !== total || snapshot.revision !== revision)) throw qqResponseError(status, operation)
    snapshot = { total, revision }

    const nextOffset = tracks.length + songs.length
    if (nextOffset > total || (nextOffset < total) !== (hasMore === 1) || (!songs.length && nextOffset !== total)) {
      throw qqResponseError(status, operation)
    }
    const page = songs.map((song) => {
      const track = normalizeQqSong(song)
      if (!track) throw qqResponseError(status, operation)
      const { id, title, artist, album, duration, coverUrl, qqSongMid, qqSongId, qqMediaMid, playbackRequirement } = track
      return { id, source: 'qq' as const, title, artist, album, duration, coverUrl, qqSongMid, qqSongId, qqMediaMid, playbackRequirement }
    })
    const signature = JSON.stringify(page.map(({ id }) => id))
    if (pages.has(signature)) throw qqResponseError(status, operation)
    pages.add(signature)
    tracks.push(...page)
    if (nextOffset === total) return tracks
  }
}

async function qqGet(url: string, params: Record<string, string>, cookie?: string, referer = 'https://y.qq.com/', operation?: string) {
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
    if (operation) {
      const root = asRecord(body)
      throw qqResponseError(response.status, operation, firstNumber(root.code) ?? undefined, firstNumber(root.subcode) ?? undefined)
    }
    throw upstreamFailure(response.status)
  }

  return {
    status: response.status,
    body,
    cookies: readSetCookies(response.headers),
  }
}

async function qqMusicuRequest(payload: Record<string, unknown>, cookie: string, operation: string): Promise<QqResponse> {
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
    const root = asRecord(body)
    throw qqResponseError(response.status, operation, firstNumber(root.code) ?? undefined, firstNumber(root.subcode) ?? undefined)
  }

  return {
    status: response.status,
    body,
    cookies: readSetCookies(response.headers),
  }
}

function qqSongRecord(value: unknown) {
  const song = asRecord(value)
  const nestedSong = asRecord(song.song_info ?? song.songInfo ?? song.track ?? song.Track)
  return Object.keys(nestedSong).length > 0 ? nestedSong : song
}

function qqSongMid(song: Record<string, unknown>) {
  return [song.songmid, song.songMid, song.mid].find((value): value is string => typeof value === 'string' && /^[a-z0-9]+$/i.test(value.trim()))?.trim() ?? ''
}

function normalizeQqSong(value: unknown): Track | null {
  const source = qqSongRecord(value)
  const songMid = qqSongMid(source)
  const songId = firstString(source.songid, source.songId, source.id)
  const nestedAlbum = asRecord(source.album)
  const albumMid = firstString(nestedAlbum.mid, source.albummid, source.albumMid)
  const pay = asRecord(source.pay)
  const paid = firstNumber(pay.pay_play, pay.payplay) === 1

  if (!songMid) {
    return null
  }

  const now = new Date().toISOString()

  return {
    id: trackId('qq', songMid),
    source: 'qq',
    title: firstString(source.songname, source.songName, source.name, source.title) || '未知歌曲',
    artist: pickQqArtist(source),
    album: firstString(nestedAlbum.name, source.albumname, source.albumName) || '未知专辑',
    duration: firstNumber(source.interval, source.duration) ?? 0,
    audioUrl: '',
    coverUrl: pickQqCoverUrl(source, albumMid, songMid),
    format: 'unknown',
    qqSongMid: songMid,
    ...(paid ? { playbackRequirement: firstNumber(pay.pay_album, pay.payalbum) === 1 ? 'purchase' as const : 'vip' as const } : {}),
    qqSongId: songId || undefined,
    qqMediaMid: firstString(asRecord(source.file).media_mid, source.strMediaMid, source.media_mid, source.mediaMid) || undefined,
    createdAt: now,
    updatedAt: now,
  }
}

async function getSdkPlaylists(cookie: string, userId: string): Promise<RemoteList[]> {
  const lists = new Map<string, RemoteList>()
  const operation = 'qq-playlists'
  function append(items: unknown, owned: boolean) {
    if (!Array.isArray(items)) throw invalidQqResponse(operation)
    for (const value of items) {
      const item = asRecord(value)
      if (item.invalid === true || item.invalid === 1) continue
      const favorite = owned && firstNumber(item.dirId, item.dirid) === 201
      const key = firstString(item.tid, item.dissid, item.id)
      const id = favorite && (!key || key === '0') ? 'liked' : key
      if (!id || id === '0' || lists.has(id)) continue
      const creator = firstString(item.uin, item.hostUin, item.creator_uin, asRecord(item.creator).uin)
      const count = firstNumber(item.songNum, item.songnum, item.song_cnt, item.count)
      if (count === null || !Number.isSafeInteger(count) || count < 0) throw invalidQqResponse(operation)
      lists.set(id, {
        provider: 'qq', providerPlaylistId: id, providerOwnerUserId: owned ? userId : creator || null,
        title: firstString(item.dirName, item.title, item.dissname, item.name) || (favorite ? '我喜欢' : 'QQ音乐歌单'),
        description: firstString(item.desc, item.description),
        coverUrl: firstString(item.logo, item.picUrl, item.picurl, item.albumPicUrl, item.cover) || null,
        globalCollectionId: null, trackCount: count, isFavorite: favorite,
      })
    }
  }
  const created = await qqRead(cookie, operation, 'music.musicasset.PlaylistBaseRead', 'GetPlaylistByUin', { uin: userId })
  append(created.v_playlist ?? (created.total === 0 ? [] : null), true)
  if (created.bFinish === false || created.bFinish === 0) throw invalidQqResponse(operation)
  const { encryptUin, euin } = cookieToJson(cookie)
  const uin = encryptUin || euin
  if (uin) {
    const seen = new Set<string>()
    for (let offset = 0; ; ) {
      const page = await qqRead(cookie, 'qq-saved-playlists', 'music.musicasset.PlaylistFavRead', 'CgiGetPlaylistFavInfo', { uin, offset, size: 100 })
      const items = page.v_list ?? (page.total === 0 ? [] : null)
      if (!Array.isArray(items)) throw invalidQqResponse(operation)
      if (Array.isArray(page.v_failTids) && page.v_failTids.length) throw invalidQqResponse(operation)
      const signature = JSON.stringify(items.map(item => firstString(asRecord(item).tid, asRecord(item).dissid, asRecord(item).id)))
      if (seen.has(signature)) throw invalidQqResponse(operation)
      seen.add(signature)
      append(items, false)
      offset += items.length
      if (page.hasmore !== 1 && page.hasmore !== true && page.hasmore !== '1') break
      if (!items.length || seen.size >= 1000) throw invalidQqResponse(operation)
    }
  }
  return [...lists.values()]
}

function normalizeQqPlaylists(body: unknown, ownerUserId: string): RemoteList[] {
  const playlists = findFirstArray(body, ['disslist', 'songlist', 'list', 'playlists', 'data', 'mymusic'])
  if (!playlists) throw upstreamFailure(502)
  return playlists.map((value) => {
    const playlist = asRecord(value)
    const listId = firstString(playlist.dissid, playlist.tid, playlist.id, playlist.dirid)
    if (!listId) throw upstreamFailure(502)
    return {
      provider: 'qq',
      providerPlaylistId: listId,
      providerOwnerUserId: ownerUserId,
      title: firstString(playlist.dissname, playlist.name, playlist.title, playlist.dirname) || 'QQ音乐歌单',
      description: firstString(playlist.desc, playlist.description) || '',
      coverUrl: firstString(playlist.logo, playlist.picurl, playlist.cover, playlist.coverUrl) || null,
      globalCollectionId: null,
      trackCount: firstNumber(playlist.songnum, playlist.song_cnt, playlist.count) ?? 0,
      isFavorite: String(playlist.dirid) === '201',
    }
  })
}

export function parseQqLrcText(lrcText: string): TimedLyricLine[] {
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

function decodeQqLrc(value: unknown) {
  if (typeof value !== 'string' || !value.trim()) return ''
  if (/^\s*\[/.test(value)) return value
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(value, 'base64'))
    return /^\s*\[/.test(text) ? text : ''
  } catch {
    return ''
  }
}

function qqLyricAssist(value: unknown) {
  return new Map(parseQqLrcText(decodeQqLrc(value)).map(({ time, text }) => [time, text]))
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
