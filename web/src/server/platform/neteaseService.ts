import type { PlatformErrorDetails, RemoteList } from '@/shared/contracts'
import { PlatformError, platformConnectionError, platformFetch, withPlatformTimeout, rejectedPlatformCredential, isRejectedPlatformCredential, reportPlatformFailure, upstreamFailure } from './request'
import { explicitPlaybackRestriction, playbackRestricted, sourceUnavailable } from './playbackErrors'
import { getQualityOption, qualityCandidates, type MusicMembership, type PlaybackQuality } from '@/shared/lib/playbackQuality'
import { membershipFromPlaybackMessage } from '@/shared/lib/trackContract'
import { AsyncLocalStorage } from 'node:async_hooks'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import type {
  AuthSession,
  KugouLyricsResult,
  NeteaseCaptchaLoginResult,
  NeteaseQrCheckResult,
  NeteaseQrImageResult,
  NeteaseQrKeyResult,
  PlaybackRequirement,
  RemotePlaylist,
  TimedLyricLine,
  Track,
} from '@/shared/types'

const CONFIGURED_NETEASE_API_BASE_URL = process.env.NETEASE_BASE_URL?.trim().replace(/\/+$/, '')
const PLAYLIST_PAGE_SIZE = 50
const PLAYLIST_TRACK_PAGE_SIZE = 1000
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) LunarChant/1.1.0'
const QR_RETRY_DELAY_MS = 650
const qrLoginCookieByKey = new Map<string, { cookie: string; expiresAt: number }>()
const nodeRequire = createRequire(import.meta.url)
const NETEASE_PACKAGE = '@neteasecloudmusicapienhanced/api'
const enhancedNeteaseApi = nodeRequire(NETEASE_PACKAGE) as {
  captcha_sent: EnhancedNeteaseApiFunction
  captcha_verify: EnhancedNeteaseApiFunction
  cloudsearch: EnhancedNeteaseApiFunction
  login_cellphone: EnhancedNeteaseApiFunction
  login_qr_check: EnhancedNeteaseApiFunction
  login_qr_create: EnhancedNeteaseApiFunction
  login_qr_key: EnhancedNeteaseApiFunction
  login_status: EnhancedNeteaseApiFunction
  lyric_new: EnhancedNeteaseApiFunction
  personalized_newsong: EnhancedNeteaseApiFunction
  playlist_detail: EnhancedNeteaseApiFunction
  playlist_track_all: EnhancedNeteaseApiFunction
  recommend_songs: EnhancedNeteaseApiFunction
  search: EnhancedNeteaseApiFunction
  song_detail: EnhancedNeteaseApiFunction
  song_url: EnhancedNeteaseApiFunction
  song_url_v1: EnhancedNeteaseApiFunction
  top_song: EnhancedNeteaseApiFunction
  user_playlist: EnhancedNeteaseApiFunction
  vip_info_v2: EnhancedNeteaseApiFunction
}

type AxiosConfig = { signal?: AbortSignal; maxRedirects?: number }
// Resolve the SDK's own Axios dependency at runtime, where the package entry is a real path.
const nativeModule = process.getBuiltinModule('node:module') as typeof import('node:module')
const installedRequire = nativeModule.createRequire(resolve('package.json'))
const neteaseAxios = nativeModule.createRequire(installedRequire.resolve(NETEASE_PACKAGE))('axios').default as {
  interceptors: { request: { use: (handler: (config: AxiosConfig) => AxiosConfig) => void } }
}
const neteaseGlobals = globalThis as typeof globalThis & {
  lunarchantNeteaseTransport?: { signals: AsyncLocalStorage<AbortSignal>; clients: WeakSet<object> }
}
const neteaseTransport = neteaseGlobals.lunarchantNeteaseTransport ??= {
  signals: new AsyncLocalStorage<AbortSignal>(),
  clients: new WeakSet<object>(),
}
if (!neteaseTransport.clients.has(neteaseAxios)) {
  // The SDK uses this Axios instance but does not forward a signal from its endpoints.
  neteaseAxios.interceptors.request.use((config) => {
    const signal = neteaseTransport.signals.getStore()
    if (signal) {
      config.signal = config.signal ? AbortSignal.any([config.signal, signal]) : signal
      config.maxRedirects = 0
    }
    return config
  })
  neteaseTransport.clients.add(neteaseAxios)
}

type EnhancedNeteaseApiFunction = (params?: Record<string, unknown>) => Promise<{
  status?: number
  body?: unknown
  cookie?: string[]
}>

interface NeteaseResponse {
  status: number
  body: unknown
  cookies: string[]
}

type NeteaseSmsOperation = 'netease-sms-send' | 'netease-sms-captcha-verify' | 'netease-sms-login' | 'netease-sms-identity'

class NeteaseHttpError extends PlatformError {
  readonly sourceRestriction?: PlatformError

  constructor(readonly upstreamStatus: number, body: unknown, gatewayOperation?: string) {
    const connectionCode = !gatewayOperation && upstreamStatus === 502 ? neteaseConnectionCode(body) : undefined
    const details: PlatformErrorDetails = gatewayOperation
      ? { provider: 'netease', operation: gatewayOperation, upstreamStatus, upstreamCode: neteaseBusinessCode(body) }
      : { provider: 'netease', operation: 'netease-sdk', sdkStatus: upstreamStatus, upstreamCode: connectionCode ? undefined : neteaseBusinessCode(body) }
    const error = connectionCode ? platformConnectionError(connectionCode, details) : upstreamFailure(upstreamStatus, details)
    super(error.status, error.code, error.message, error.details)
    const restriction = readNeteaseAudio(body).restriction
    if (restriction) this.sourceRestriction = new PlatformError(restriction.status, restriction.code, restriction.message, details)
  }
}

export async function getNeteaseQrKey(): Promise<NeteaseQrKeyResult> {
  const requestKey = enhancedNeteaseApi.login_qr_key
  const response = await callEnhancedNeteaseApi(requestKey).catch(async (error: unknown) => {
    if (!(error instanceof NeteaseHttpError) || ![502, 503, 504].includes(error.upstreamStatus)) {
      throw error
    }
    await delay(QR_RETRY_DELAY_MS)
    return callEnhancedNeteaseApi(requestKey)
  })
  const body = asRecord(response.body)
  const data = asRecord(body.data)
  const key = typeof data.unikey === 'string' ? data.unikey : ''

  if (!key) {
    throw new PlatformError(502, 'PLATFORM_INVALID_RESPONSE', '网易云未返回本次扫码所需的二维码凭据，请刷新。', { provider: 'netease', operation: 'netease-qr-key', upstreamCode: neteaseBusinessCode(body) })
  }

  storeNeteaseQrCookies(key, response.cookies)

  return { key }
}

export async function createNeteaseQrImage(key: string): Promise<NeteaseQrImageResult> {
  const normalizedKey = key.trim()

  if (!normalizedKey) {
    throw new Error('缺少网易云二维码 key。')
  }

  const response = await callEnhancedNeteaseApi(enhancedNeteaseApi.login_qr_create, {
    key: normalizedKey,
    qrimg: true,
    cookie: getNeteaseQrCookie(normalizedKey),
  })
  const body = asRecord(response.body)
  const data = asRecord(body.data)
  const qrUrl = typeof data.qrurl === 'string' ? data.qrurl : ''
  const qrImage = typeof data.qrimg === 'string' ? data.qrimg : ''

  if (!qrUrl || !qrImage) {
    throw new PlatformError(502, 'PLATFORM_INVALID_RESPONSE', '网易云未返回完整的二维码图片，请刷新。', { provider: 'netease', operation: 'netease-qr-create', upstreamCode: neteaseBusinessCode(body) })
  }

  storeNeteaseQrCookies(normalizedKey, response.cookies)

  return {
    key: normalizedKey,
    qrUrl,
    qrImage,
  }
}

export async function checkNeteaseQrLogin(key: string): Promise<NeteaseQrCheckResult> {
  const normalizedKey = key.trim()

  if (!normalizedKey) {
    throw new Error('缺少网易云二维码 key。')
  }

  const response = await requestNeteaseQrCheck(normalizedKey)
  const body = asRecord(response.body)
  const code = Number(body.code)
  if (![800, 801, 802, 803, 404].includes(code)) {
    throw new PlatformError(502, 'UPSTREAM_REQUEST_REJECTED', '网易云返回了无法识别的扫码状态，请刷新二维码。', { provider: 'netease', operation: 'netease-qr-poll', sdkStatus: response.status, upstreamCode: neteaseBusinessCode(body) })
  }
  const message = typeof body.message === 'string' ? body.message : getNeteaseQrStatusMessage(code)

  storeNeteaseQrCookies(normalizedKey, response.cookies)

  if (code === 803) {
    const cookie = mergeCookieTexts(getNeteaseQrCookie(normalizedKey), typeof body.cookie === 'string' ? body.cookie : '', buildCookie(response.cookies))
    const session = (await createNeteaseSessionFromBody(cookie, body)) ?? await resolveNeteaseSession(cookie)
    qrLoginCookieByKey.delete(normalizedKey)

    return {
      status: 'authorized',
      code,
      message,
      session,
    }
  }

  if (code === 800 || code === 404) {
    qrLoginCookieByKey.delete(normalizedKey)
  }

  return {
    status: getNeteaseQrStatus(code),
    code,
    message,
  }
}

async function requestNeteaseQrCheck(key: string): Promise<NeteaseResponse> {
  try {
    const response = await callEnhancedNeteaseApi(enhancedNeteaseApi.login_qr_check, {
      key,
      cookie: getNeteaseQrCookie(key),
    })

    if (pickNeteaseApiCode(response.body) === 502) {
      return callEnhancedNeteaseApi(enhancedNeteaseApi.login_qr_check, {
        key,
        noCookie: true,
      })
    }

    return response
  } catch (error) {
    if (isNeteaseHttpError(error, 502)) {
      return callEnhancedNeteaseApi(enhancedNeteaseApi.login_qr_check, {
        key,
        noCookie: true,
      })
    }

    if (!isNeteaseNotFoundError(error)) {
      throw error
    }

    await delay(QR_RETRY_DELAY_MS)

    try {
      return await callEnhancedNeteaseApi(enhancedNeteaseApi.login_qr_check, {
        key,
        cookie: getNeteaseQrCookie(key),
      })
    } catch (retryError) {
      if (isNeteaseHttpError(retryError, 502)) {
        return callEnhancedNeteaseApi(enhancedNeteaseApi.login_qr_check, {
          key,
          noCookie: true,
        })
      }

      if (!isNeteaseNotFoundError(retryError)) {
        throw retryError
      }

      return {
        status: 200,
        body: {
          code: 404,
          message: '二维码状态接口返回 Not Found，请刷新二维码后重试。',
        },
        cookies: [],
      }
    }
  }
}

export async function sendNeteaseCaptcha(mobile: string): Promise<void> {
  assertMobile(mobile)

  const operation = 'netease-sms-send'
  const response = await callEnhancedNeteaseApi(enhancedNeteaseApi.captcha_sent, {
    phone: mobile,
    ctcode: '86',
  }, operation)
  if (String(pickNeteaseApiCode(response.body) ?? response.status) !== '200') {
    throw neteaseSmsFailure(operation, response.status, response.body)
  }
}

export async function loginNeteaseByCaptcha(mobile: string, captcha: string): Promise<NeteaseCaptchaLoginResult> {
  assertMobile(mobile)

  const normalizedCaptcha = captcha.trim()

  if (!/^\d{4,8}$/.test(normalizedCaptcha)) {
    throw new Error('请输入正确的网易云短信验证码')
  }

  await verifyNeteaseCaptcha(mobile, normalizedCaptcha)

  const operation = 'netease-sms-login'
  const response = await callEnhancedNeteaseApi(enhancedNeteaseApi.login_cellphone, {
    phone: mobile,
    captcha: normalizedCaptcha,
    countrycode: '86',
  }, operation)
  const body = asRecord(response.body)
  const cookie = buildCookie(response.cookies) || (typeof body.cookie === 'string' ? body.cookie : '')

  if (String(pickNeteaseApiCode(body)) !== '200' || !cookie) {
    throw neteaseSmsFailure(operation, response.status, body)
  }

  return {
    session: (await createNeteaseSessionFromBody(cookie, body)) ?? await resolveNeteaseSession(cookie, 'netease-sms-identity'),
    message: '网易云登录成功。',
  }
}

async function verifyNeteaseCaptcha(mobile: string, captcha: string) {
  const operation = 'netease-sms-captcha-verify'
  const response = await callEnhancedNeteaseApi(enhancedNeteaseApi.captcha_verify, {
    phone: mobile,
    captcha,
    ctcode: '86',
  }, operation)
  const body = asRecord(response.body)

  if (body.data !== true || String(pickNeteaseApiCode(body) ?? response.status) !== '200') {
    throw neteaseSmsFailure(operation, response.status, body)
  }
}

function neteaseSmsFailure(operation: NeteaseSmsOperation, sdkStatus: number | undefined, body: unknown) {
  const payload = asRecord(body)
  const upstreamCode = neteaseBusinessCode(body)
  const upstreamMessage = firstString(payload.message, payload.msg) ?? ''
  const connectionCode = sdkStatus === 502 ? neteaseConnectionCode(body) : undefined
  const details: PlatformErrorDetails = { operation, sdkStatus, upstreamCode: connectionCode ? undefined : upstreamCode, connectionCode }

  if (operation === 'netease-sms-login' && upstreamCode === 10004) {
    return new PlatformError(403, 'PLATFORM_LOGIN_RESTRICTED', '网易云因安全原因拒绝了短信登录。请在网易云音乐客户端确认登录后，使用扫码授权。', details)
  }

  if (operation === 'netease-sms-captcha-verify' || operation === 'netease-sms-login') {
    const explicitRejection = /^(?:短信)?验证码(?:错误或已过期|错误|不正确|无效|已?过期)[。！!]?$/u.test(upstreamMessage)
    const rejected = operation === 'netease-sms-captcha-verify' && upstreamCode === 200 && payload.data === false
    if (explicitRejection || rejected) {
      return new PlatformError(400, 'INVALID_CODE', '网易云验证码错误或已过期，请重新获取验证码。', {
        ...details, ...(explicitRejection ? { upstreamMessage } : {}),
      })
    }
  }

  if (sdkStatus === 200 && (upstreamCode === 200 || upstreamCode === undefined)) {
    return new PlatformError(502, 'PLATFORM_INVALID_RESPONSE', '网易云返回的短信授权结果不完整，请重试。', details)
  }
  if (connectionCode) return platformConnectionError(connectionCode, details)
  const failureStatus = sdkStatus === 200 ? upstreamCode : sdkStatus
  return upstreamFailure(failureStatus ?? 502, details)
}

function neteaseConnectionCode(body: unknown) {
  const { message, msg } = asRecord(body)
  return firstString(message, msg)?.match(/\b(?:EAI_AGAIN|ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|CERT_HAS_EXPIRED|ERR_TLS_CERT_ALTNAME_INVALID|UNABLE_TO_VERIFY_LEAF_SIGNATURE)\b/)?.[0]
}

function neteaseBusinessCode(body: unknown) {
  const code = pickNeteaseApiCode(body)
  return code !== null && /^-?[0-9]{1,9}$/.test(String(code)) ? Number(code) : undefined
}

export async function searchNeteaseTracks(trimmedKeyword: string, cookie: string, page: number, limit: number) {
  const encodedKeyword = encodeURIComponent(trimmedKeyword)
  const offset = (page - 1) * limit
  const params = { keywords: trimmedKeyword, limit, offset }
  const endpointLoaders = [
    () => requestNeteaseCatalog(`/cloudsearch?keywords=${encodedKeyword}&limit=${limit}&offset=${offset}&timestamp=${Date.now()}`, enhancedNeteaseApi.cloudsearch, cookie, params),
    () => requestNeteaseCatalog(`/search?keywords=${encodedKeyword}&limit=${limit}&offset=${offset}&timestamp=${Date.now()}`, enhancedNeteaseApi.search, cookie, params),
  ]

  let failure: unknown
  for (const loadTracks of endpointLoaders) {
    try {
      const { body } = await loadTracks()
      const result = asRecord(asRecord(body).result)
      if (String(pickNeteaseApiCode(body)) === '301') {
        throw new PlatformError(403, 'PLATFORM_SEARCH_RESTRICTED', '网易云拒绝了这次搜索，请更换平台或稍后重试')
      }
      if (String(pickNeteaseApiCode(body)) !== '200' || (!Array.isArray(result.songs) && result.songCount !== 0)) {
        throw new PlatformError(502, 'PLATFORM_INVALID_RESPONSE', '网易云未返回有效的搜索结果')
      }
      const tracks = normalizeNeteaseSearchResponse(body)
      const rawCount = Array.isArray(result.songs) ? result.songs.length : 0
      if (rawCount && !tracks.length) throw new PlatformError(502, 'PLATFORM_INVALID_RESPONSE', '网易云未返回有效的搜索结果')
      return {
        tracks, rawCount, total: result.songCount,
        hasMore: result.hasMore ?? result.more ?? result.hasMoreSong,
      }
    } catch (error) {
      if (isRejectedPlatformCredential(error) || (error instanceof Error && error.name === 'AbortError')) throw error
      failure = error
    }
  }

  throw failure
}

export async function getNeteaseDailyRecommend(cookie: string): Promise<Track[]> {
  const response = await requestNeteaseCatalog(
    `/recommend/songs?timestamp=${Date.now()}`, enhancedNeteaseApi.recommend_songs, cookie,
  )
  const body = asRecord(response.body)
  const data = asRecord(body.data)
  if (String(body.code) !== '200' || !Array.isArray(data.dailySongs)) {
    throw new PlatformError(502, 'PLATFORM_INVALID_RESPONSE', '网易云未返回有效的每日推荐')
  }
  const songs = data.dailySongs

  return normalizeNeteaseRecommendations(songs, data.privileges ?? body.privileges, cookie)
}

export async function getNeteaseMoreSongs(cookie: string): Promise<Track[]> {
  const endpointLoaders = [
    async () => {
      const response = await requestNeteaseCatalog(
        `/personalized/newsong?limit=30&timestamp=${Date.now()}`, enhancedNeteaseApi.personalized_newsong, cookie, { limit: 30 },
      )
      const body = asRecord(response.body)
      if (String(body.code) !== '200' || !Array.isArray(body.result)) {
        throw new PlatformError(502, 'PLATFORM_INVALID_RESPONSE', '网易云未返回有效的新歌推荐')
      }
      const songs = body.result

      return normalizeNeteaseRecommendations(songs, body.privileges, cookie)
    },
    async () => {
      const response = await requestNeteaseCatalog(
        `/top/song?type=0&timestamp=${Date.now()}`, enhancedNeteaseApi.top_song, cookie, { type: 0 },
      )
      const body = asRecord(response.body)
      if (String(body.code) !== '200' || !Array.isArray(body.data)) {
        throw new PlatformError(502, 'PLATFORM_INVALID_RESPONSE', '网易云未返回有效的新歌列表')
      }
      const songs = body.data

      return normalizeNeteaseRecommendations(songs, body.privileges, cookie)
    },
  ]

  let receivedSongs = false
  let failure: unknown
  for (const loadSongs of endpointLoaders) {
    try {
      const songs = await loadSongs()
      receivedSongs = true

      if (songs.length > 0) {
        return dedupeTracks(songs)
      }
    } catch (error) {
      if (isRejectedPlatformCredential(error)) throw error
      failure = error
      reportPlatformFailure('netease-new-songs-fallback', error)
    }
  }

  if (!receivedSongs) throw failure
  return []
}

function requestNeteaseCatalog(
  path: string,
  endpoint: EnhancedNeteaseApiFunction,
  cookie: string,
  params: Record<string, unknown> = {},
  deadline?: AbortSignal,
) {
  return CONFIGURED_NETEASE_API_BASE_URL
    ? neteaseRequest(path, cookie, deadline)
    : callEnhancedNeteaseApi(endpoint, { ...params, cookie }, undefined, deadline)
}

export async function getNeteaseUserPlaylists(cookie: string, fallbackUserId?: string): Promise<RemoteList[]> {
  const userId = fallbackUserId?.trim() || (await resolveNeteaseSession(cookie)).userId

  if (!userId || userId.startsWith('netease-cookie-')) {
    throw new Error('当前网易云登录信息缺少真实用户 ID，请重新登录后再同步歌单。')
  }

  const playlists: RemoteList[] = []
  const seenIds = new Set<string>()
  let more = true
  while (more) {
    const response = await requestNeteaseCatalog(
      '/user/playlist?uid=' + encodeURIComponent(userId) + '&limit=' + PLAYLIST_PAGE_SIZE + '&offset=' + playlists.length,
      enhancedNeteaseApi.user_playlist, cookie, { uid: userId, limit: PLAYLIST_PAGE_SIZE, offset: playlists.length },
    )
    const body = asRecord(response.body)
    if (String(body.code) !== '200' || !Array.isArray(body.playlist)) {
      throw new PlatformError(502, 'NETEASE_PLAYLIST_READ_FAILED', '网易云未返回有效的歌单列表。')
    }

    for (const item of body.playlist) {
      const playlist = normalizeNeteasePlaylist(item, userId)
      if (!playlist || seenIds.has(playlist.providerPlaylistId)) {
        throw new PlatformError(502, 'NETEASE_PLAYLIST_READ_FAILED', '网易云歌单分页返回了无效或重复的歌单。')
      }
      seenIds.add(playlist.providerPlaylistId)
      playlists.push(playlist)
    }

    more = typeof body.more === 'boolean' ? body.more : body.playlist.length >= PLAYLIST_PAGE_SIZE
    if (more && body.playlist.length === 0) {
      throw new PlatformError(502, 'NETEASE_PLAYLIST_READ_FAILED', '网易云歌单分页未返回剩余的歌单。')
    }
  }

  return playlists
}

export async function resolveNeteaseTrack(track: Track, cookie: string, hasVip?: boolean, quality?: PlaybackQuality): Promise<Track> {
  const neteaseId = track.neteaseId ?? (track.source === 'netease' ? track.id.replace(/^netease:/, '') : '')

  if (!neteaseId) {
    throw new Error('当前网易云歌曲缺少歌曲 id。')
  }

  const source = await resolveNeteaseAudio(neteaseId, cookie, quality)

  if (!source.url) {
    const requirement = source.requirement === undefined ? track.playbackRequirement : source.requirement
    const failure = source.restriction ?? sourceUnavailable('netease', requirement, hasVip, track.playbackMembership)
    throw new PlatformError(failure.status, failure.code, failure.message, source.details)
  }

  return {
    ...track,
    source: 'netease',
    neteaseId,
    audioUrl: source.url,
    resolvedQuality: source.quality,
    updatedAt: new Date().toISOString(),
  }
}

async function resolveNeteaseAudio(neteaseId: string, cookie: string, quality?: PlaybackQuality) {
  if (quality) {
    const candidates = qualityCandidates('netease', quality)
    let fallback: ReturnType<typeof readNeteaseAudio> | undefined
    let preview: ReturnType<typeof readNeteaseAudio> | undefined
    let empty: ReturnType<typeof readNeteaseAudio> | undefined
    let lastError: unknown
    for (const level of candidates) {
      if (fallback?.quality === level) return fallback
      try {
        const source = await requestNeteaseQualitySource(neteaseId, cookie, level)
        if (!source.url) {
          if (!empty || source.restriction || (!empty.restriction && empty.requirement === undefined)) empty = source
          continue
        }
        if (source.quality && !candidates.includes(source.quality)) continue
        if (source.preview) {
          preview ??= source
        } else if (source.quality === level) {
          return source
        } else if (!fallback || (source.quality && (!fallback.quality || candidates.indexOf(source.quality) < candidates.indexOf(fallback.quality)))) {
          fallback = source
        }
      } catch (error) {
        if (isRejectedPlatformCredential(error) || (error instanceof Error && error.name === 'AbortError')) throw error
        lastError = (error instanceof NeteaseHttpError ? error.sourceRestriction : undefined) ?? lastError ?? error
      }
    }
    if (fallback) return fallback
    if (preview) return preview
    if (empty) return empty
    if (lastError) throw lastError
    return readNeteaseAudio(null)
  }
  if (!CONFIGURED_NETEASE_API_BASE_URL) {
    try {
      return await requestNeteaseBitrateSource(neteaseId, cookie, 320_000)
    } catch (error) {
      throw error instanceof NeteaseHttpError ? error.sourceRestriction ?? error : error
    }
  }

  const encodedId = encodeURIComponent(neteaseId)
  const candidates = [
    `/song/url/v1?id=${encodedId}&level=exhigh`,
    `/song/url/v1?id=${encodedId}&level=standard`,
    `/song/url?id=${encodedId}&br=320000`,
    `/song/download/url?id=${encodedId}&br=320000`,
  ]

  let emptySource: ReturnType<typeof readNeteaseAudio> | undefined
  let restriction: PlatformError | undefined
  let failure: unknown
  for (const path of candidates) {
    try {
      const response = await neteaseRequest(`${path}&timestamp=${Date.now()}`, cookie)
      const payload = asRecord(response.body)
      const source = readNeteaseAudio(payload)
      restriction ??= source.restriction
      if (String(payload.code) !== '200' || !('data' in payload)) {
        throw new PlatformError(502, 'PLATFORM_INVALID_RESPONSE', '网易云未返回有效的音源信息')
      }
      if (source.url) return source
      if (!emptySource || emptySource.requirement === undefined) emptySource = source
    } catch (error) {
      if (isRejectedPlatformCredential(error) || (error instanceof Error && error.name === 'AbortError')) throw error
      if (error instanceof NeteaseHttpError) restriction ??= error.sourceRestriction
      failure = error
      reportPlatformFailure('netease-source-fallback', error)
    }
  }

  if (emptySource) return { ...emptySource, restriction }
  throw restriction ?? failure
}

async function requestNeteaseQualitySource(neteaseId: string, cookie: string, level: string) {
  if (CONFIGURED_NETEASE_API_BASE_URL) {
    const path = '/song/url/v1?id=' + encodeURIComponent(neteaseId) + '&level=' + level + '&timestamp=' + Date.now()
    const response = await neteaseRequest(path, cookie)
    return readNeteaseAudio(response.body)
  }
  // The local SDK's bitrate endpoint supports both MP3 qualities.
  if (level === 'standard' || level === 'exhigh') {
    return requestNeteaseBitrateSource(neteaseId, cookie, level === 'standard' ? 128_000 : 320_000)
  }
  const response = await callEnhancedNeteaseApi(enhancedNeteaseApi.song_url_v1, { id: neteaseId, level, cookie })
  return readNeteaseAudio(response.body)
}

async function requestNeteaseBitrateSource(neteaseId: string, cookie: string, br: number) {
  const response = await callEnhancedNeteaseApi(enhancedNeteaseApi.song_url, { id: neteaseId, br, cookie })
  const payload = asRecord(response.body)
  const source = readNeteaseAudio(payload)
  if ((String(payload.code) !== '200' || !('data' in payload)) && !source.restriction) {
    throw new PlatformError(502, 'PLATFORM_INVALID_RESPONSE', '网易云未返回有效的音源信息')
  }
  return source
}

function readNeteaseAudio(body: unknown) {
  const root = asRecord(body)
  // 取源请求只包含一首歌。
  const song = asRecord(Array.isArray(root.data) ? root.data[0] : root.data)
  const privilege = asRecord(song.privilege)
  const quality = getQualityOption('netease', song.level)?.id ??
    (Number(song.br) === 320_000 ? 'exhigh' : Number(song.br) === 128_000 ? 'standard' : undefined)
  return {
    url: typeof song.url === 'string' ? song.url.trim() : '',
    details: { provider: 'netease' as const, operation: 'netease-source', upstreamState: neteaseBusinessCode(song), upstreamCode: neteaseBusinessCode(root) },
    quality,
    preview: Boolean(song.freeTrialInfo && song.freeTrialInfo !== 'null'),
    requirement: Number(song.payed ?? privilege.payed) > 0 ? null : neteasePlaybackRequirement(song.fee ?? privilege.fee),
    restriction: privilege.toast === true || song.toast === true
      ? playbackRestricted('netease', 'region')
      : explicitPlaybackRestriction('netease', song.message ?? song.msg ?? root.message ?? root.msg),
  }
}

export async function getNeteaseLyrics(track: Track, cookie: string): Promise<KugouLyricsResult | null> {
  const neteaseId = track.neteaseId ?? (track.source === 'netease' ? track.id.replace(/^netease:/, '') : '')

  if (!neteaseId) {
    return null
  }

  const response = await requestNeteaseCatalog(
    `/lyric?id=${encodeURIComponent(neteaseId)}&timestamp=${Date.now()}`, enhancedNeteaseApi.lyric_new, cookie, { id: neteaseId },
  )
  const body = asRecord(response.body)
  const tlyric = asRecord(body.tlyric)
  const translationText = typeof tlyric.lyric === 'string' ? tlyric.lyric : ''
  const translationLines = parseNeteaseTranslationText(translationText)
  const romalrc = asRecord(body.romalrc)
  const romanizationText = typeof romalrc.lyric === 'string' ? romalrc.lyric : ''
  const romanizationLines = parseNeteaseRomanizationText(romanizationText)
  const yrc = asRecord(body.yrc)
  const yrcLyric = typeof yrc.lyric === 'string' ? yrc.lyric : ''
  const yrcLines = parseNeteaseYrcText(yrcLyric)

  if (yrcLines.length > 0) {
    return {
      kind: 'krc',
      raw: yrcLyric,
      lines: mergeNeteaseLyricAssist(yrcLines, translationLines, romanizationLines),
    }
  }

  const klyric = asRecord(body.klyric)
  const klyricText = typeof klyric.lyric === 'string' ? klyric.lyric : ''
  const klyricLines = parseNeteaseKlyricText(klyricText)

  if (klyricLines.length > 0) {
    return {
      kind: 'krc',
      raw: klyricText,
      lines: mergeNeteaseLyricAssist(klyricLines, translationLines, romanizationLines),
    }
  }

  const lrc = asRecord(body.lrc)
  const lyric = typeof lrc.lyric === 'string' ? lrc.lyric : ''

  if (!lyric.trim()) {
    logNeteaseLyricFallback(neteaseId, {
      hasYrc: Boolean(yrcLyric.trim()),
      hasKlyric: Boolean(klyricText.trim()),
      hasLrc: false,
      yrcLength: yrcLyric.length,
      klyricLength: klyricText.length,
    })
    return null
  }

  logNeteaseLyricFallback(neteaseId, {
    hasYrc: Boolean(yrcLyric.trim()),
    hasKlyric: Boolean(klyricText.trim()),
    hasLrc: true,
    yrcLength: yrcLyric.length,
    klyricLength: klyricText.length,
  })

  return {
    kind: 'krc',
    raw: lyric,
    lines: mergeNeteaseLyricAssist(parseNeteasePlainLrcText(lyric), translationLines, romanizationLines),
  }
}

export async function getNeteasePlaylistTracks(playlistId: string, cookie: string): Promise<RemotePlaylist['tracks']> {
  const encodedPlaylistId = encodeURIComponent(playlistId)
  const detail = () => requestNeteaseCatalog(
    '/playlist/detail?id=' + encodedPlaylistId + '&timestamp=' + Date.now(),
    enhancedNeteaseApi.playlist_detail, cookie, { id: playlistId },
  )
  const sources = [
    {
      detail,
      page: (_offset: number, ids: string[]) => requestNeteaseCatalog(
        '/song/detail?ids=' + ids.join(','), enhancedNeteaseApi.song_detail, cookie, { ids: ids.join(',') },
      ),
    },
    {
      detail,
      page: (offset: number, ids: string[]) => requestNeteaseCatalog(
        `/playlist/track/all?id=${encodedPlaylistId}&offset=${offset}&limit=${ids.length}&timestamp=${Date.now()}`,
        enhancedNeteaseApi.playlist_track_all, cookie, { id: playlistId, offset, limit: ids.length },
      ),
    },
  ]

  let failure: unknown
  for (const source of sources) {
    try {
      const body = asRecord((await source.detail()).body)
      const playlist = asRecord(body.playlist)
      if (String(body.code) !== '200' || !Array.isArray(playlist.trackIds)) {
        throw new Error('Incomplete NetEase playlist detail')
      }

      const trackIds = playlist.trackIds.map((entry) => String(asRecord(entry).id))
      // 网易云显示的曲目数可能滞后，以详情返回的曲目 ID 顺序为准。
      if (trackIds.length === 0 && (Number(playlist.trackCount) > 0 ||
        (Array.isArray(playlist.tracks) && playlist.tracks.length > 0))) {
        throw new Error('Missing NetEase playlist track IDs')
      }
      if (!trackIds.every((id) => /^[1-9]\d*$/.test(id))) throw new Error('Invalid NetEase playlist track IDs')

      const inline = Array.isArray(playlist.tracks) ? playlist.tracks : []
      const result = normalizeNeteasePlaylistTracks(inline, trackIds.slice(0, inline.length)) ?? []
      for (let offset = result.length; offset < trackIds.length; offset += PLAYLIST_TRACK_PAGE_SIZE) {
        const ids = trackIds.slice(offset, offset + PLAYLIST_TRACK_PAGE_SIZE)
        const page = asRecord((await source.page(offset, ids)).body)
        const members = String(page.code) === '200' ? normalizeNeteasePlaylistTracks(page.songs, ids) : null
        if (!members) throw new Error('Incomplete NetEase playlist tracks')
        result.push(...members)
      }
      return result
    } catch (error) {
      if (isRejectedPlatformCredential(error) || (error instanceof Error && error.name === 'AbortError')) throw error
      failure = error
      reportPlatformFailure('netease-playlist-tracks', error)
    }
  }

  if (failure instanceof PlatformError && failure.code === 'PLATFORM_TIMEOUT') throw failure
  throw new PlatformError(502, 'NETEASE_PLAYLIST_READ_FAILED', '网易云未返回完整的歌单曲目，请稍后重试。')
}

function normalizeNeteasePlaylistTracks(items: unknown, trackIds: string[]): RemotePlaylist['tracks'] | null {
  if (!Array.isArray(items)) return null

  const expected = new Set(trackIds)
  const tracksById = new Map<string, RemotePlaylist['tracks'][number]>()
  for (const item of items) {
    const track = normalizeNeteaseRemoteTrack(item)
    if (!track?.neteaseId || !expected.has(track.neteaseId)) return null
    tracksById.set(track.neteaseId, track)
  }
  const tracks: RemotePlaylist['tracks'] = []
  for (const id of trackIds) {
    const track = tracksById.get(id)
    if (!track) return null
    tracks.push(track)
  }
  return tracks
}

async function resolveNeteaseSession(cookie: string, smsOperation?: NeteaseSmsOperation): Promise<AuthSession> {
  const normalizedCookie = cookie.trim()

  if (!normalizedCookie) {
    throw new Error('网易云登录成功，但没有返回有效 Cookie。')
  }

  const response = await callEnhancedNeteaseApi(enhancedNeteaseApi.login_status, {
    cookie: normalizedCookie,
  }, smsOperation)
  const body = asRecord(response.body)
  const data = asRecord(body.data)
  const profile = asRecord(data.profile)
  const account = asRecord(data.account)
  const userIdValue = profile.userId ?? account.id
  const userId = typeof userIdValue === 'number' || typeof userIdValue === 'string' ? String(userIdValue) : ''
  if (!/^[1-9]\d*$/.test(userId)) {
    throw new PlatformError(502, 'PLATFORM_IDENTITY_UNAVAILABLE', '网易云暂未返回账号身份，请重试授权', smsOperation ? { operation: smsOperation } : undefined)
  }

  return withNeteaseVipState({
    provider: 'netease',
    userId,
    cookie: normalizedCookie,
    nickname: typeof profile.nickname === 'string' ? profile.nickname : undefined,
    avatarUrl: typeof profile.avatarUrl === 'string' ? profile.avatarUrl : null,
  })
}

async function createNeteaseSessionFromBody(cookie: string, body: unknown): Promise<AuthSession | null> {
  const normalizedCookie = cookie.trim()
  const root = asRecord(body)
  const profile = asRecord(root.profile)
  const account = asRecord(root.account)
  const nestedData = asRecord(root.data)
  const nestedProfile = asRecord(nestedData.profile)
  const nestedAccount = asRecord(nestedData.account)
  const userIdValue = profile.userId ?? account.id ?? nestedProfile.userId ?? nestedAccount.id
  const userId = typeof userIdValue === 'number' || typeof userIdValue === 'string' ? String(userIdValue) : ''

  if (!normalizedCookie || !/^[1-9]\d*$/.test(userId)) {
    return null
  }

  const nickname = firstString(profile.nickname, nestedProfile.nickname)
  const avatarUrl = firstString(profile.avatarUrl, nestedProfile.avatarUrl)

  return withNeteaseVipState({
    provider: 'netease',
    userId,
    cookie: normalizedCookie,
    nickname,
    avatarUrl: avatarUrl ?? null,
  })
}

async function withNeteaseVipState(session: AuthSession): Promise<AuthSession> {
  try {
    return {
      ...session,
      hasVip: await getNeteaseVipState(session.cookie, session.userId),
    }
  } catch (error) {
    console.warn(
      '[auralis:netease-vip-state]')

    return {
      ...session,
      hasVip: false,
    }
  }
}

async function getNeteaseVipState(cookie: string, userId: string) {
  const response = await callEnhancedNeteaseApi(enhancedNeteaseApi.vip_info_v2, {
    cookie,
    uid: userId,
  })

  return hasActiveNeteaseVip(response.body)
}

export async function getNeteaseMembership(cookie: string, userId: string): Promise<MusicMembership> {
  const response = await callEnhancedNeteaseApi(enhancedNeteaseApi.vip_info_v2, { cookie, uid: userId })
  const data = asRecord(asRecord(response.body).data)
  if (String(pickNeteaseApiCode(response.body)) !== '200' || !Object.keys(data).length) {
    throw new PlatformError(502, 'PLATFORM_INVALID_RESPONSE', '网易云未返回可确认的会员信息。', {
      provider: 'netease', operation: 'netease-membership', sdkStatus: response.status, upstreamCode: neteaseBusinessCode(response.body),
    })
  }
  for (const [tier, record] of [
    ['netease-svip', asRecord(data.redplus ?? data.redPlus)],
    ['netease-vip', asRecord(data.associator)],
    ['netease-listen', asRecord(data.musicPackage)],
  ] as const) {
    const expiresAt = Number(record.expireTime)
    if (Number(record.vipCode) > 0 && expiresAt > Date.now()) return { tier, expiresAt }
  }
  if (hasActiveNeteaseVip(data)) return { tier: 'other' }
  return { tier: typeof data.vipType === 'number' || 'associator' in data ? 'none' : 'unknown' }
}

async function callEnhancedNeteaseApi(fn: EnhancedNeteaseApiFunction, params: Record<string, unknown> = {}, smsOperation?: NeteaseSmsOperation, deadline?: AbortSignal): Promise<NeteaseResponse> {
  try {
    const result = await withPlatformTimeout((signal) => neteaseTransport.signals.run(signal, () => fn(params)), deadline)
    const status = typeof result.status === 'number' ? result.status : 200
    const body = result.body ?? result
    const cookies = Array.isArray(result.cookie) ? result.cookie : []

    if (params.cookie && (status === 401 || String(pickNeteaseApiCode(body)) === '301')) throw rejectedPlatformCredential()
    if (status !== 200) {
      throw smsOperation ? neteaseSmsFailure(smsOperation, status, body) : new NeteaseHttpError(status, body)
    }

    return {
      status,
      body,
      cookies,
    }
  } catch (error) {
    if (error instanceof PlatformError) {
      if (smsOperation && !error.details) {
        throw new PlatformError(error.status, error.code, error.message, { operation: smsOperation })
      }
      throw error
    }
    if (error instanceof Error && error.name === 'AbortError') {
      throw error
    }

    const record = asRecord(error)
    const body = record.body
    const status = typeof record.status === 'number' ? record.status : undefined
    if (params.cookie && (status === 401 || String(pickNeteaseApiCode(body)) === '301')) throw rejectedPlatformCredential()
    throw smsOperation ? neteaseSmsFailure(smsOperation, status, body) : new NeteaseHttpError(status ?? 502, body)
  }
}

async function neteaseRequest(path: string, cookie?: string, signal?: AbortSignal): Promise<NeteaseResponse> {
  const base = URL.parse(CONFIGURED_NETEASE_API_BASE_URL ?? '')
  if (!base || (base.protocol !== 'https:' && !(base.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname))) ||
      base.username || base.password || base.search || base.hash) {
    throw new PlatformError(503, 'PLATFORM_CONFIGURATION_INVALID', '网易云网关配置无效')
  }
  const response = await platformFetch(`${base.href.replace(/\/$/, '')}${path}`, {
    redirect: 'error',
    signal,
    headers: {
      'User-Agent': USER_AGENT,
      ...(cookie ? { Cookie: cookie } : {}),
    },
  })
  const body: unknown = await response.json().catch(() => null)

  if (cookie && (response.status === 401 || String(pickNeteaseApiCode(body)) === '301')) throw rejectedPlatformCredential()
  if (!response.ok) {
    reportPlatformFailure('netease-gateway', { status: response.status })
    throw new NeteaseHttpError(response.status, body, path.split('?')[0])
  }
  if (!body) throw new PlatformError(502, 'PLATFORM_INVALID_RESPONSE', '网易云未返回有效数据')

  return {
    status: response.status,
    body,
    cookies: readSetCookies(response.headers),
  }
}

function isNeteaseNotFoundError(error: unknown) {
  return error instanceof NeteaseHttpError && error.upstreamStatus === 404
}

function isNeteaseHttpError(error: unknown, status: number) {
  return error instanceof NeteaseHttpError
    ? error.upstreamStatus === status
    : error instanceof Error && error.message.includes(`HTTP ${status}`)
}

function delay(milliseconds: number) {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, milliseconds)
  })
}

function getNeteaseQrStatus(code: number): NeteaseQrCheckResult['status'] {
  if (code === 802) {
    return 'scanned'
  }

  if (code === 800 || code === 404) {
    return 'expired'
  }

  return 'waiting'
}

function getNeteaseQrStatusMessage(code: number) {
  if (code === 802) {
    return '已扫码，请在手机上确认登录。'
  }

  if (code === 800) {
    return '二维码已过期，请刷新后重试。'
  }

  return '等待扫码。'
}

function parseNeteaseKlyricText(klyricText: string): TimedLyricLine[] {
  if (!klyricText.trim()) {
    return []
  }

  return klyricText
    .split(/\r?\n/)
    .flatMap((line) => parseNeteaseKlyricLine(line))
    .sort((a, b) => a.time - b.time)
}

function parseNeteasePlainLrcText(lrcText: string): TimedLyricLine[] {
  if (!lrcText.trim()) {
    return []
  }

  return lrcText
    .split(/\r?\n/)
    .flatMap((line) => parseNeteasePlainLrcLine(line))
    .sort((a, b) => a.time - b.time)
}

function parseNeteasePlainLrcLine(line: string): TimedLyricLine[] {
  const matches = [...line.matchAll(/\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?]/g)]
  const text = line.replace(/\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?]/g, '').trim()

  if (matches.length === 0 || !text) {
    return []
  }

  return matches.map((match) => ({
    time: parseNeteaseLrcTimestamp(match),
    text,
  }))
}

function parseNeteaseTranslationText(translationText: string) {
  return parseNeteasePlainLrcText(translationText)
}

function parseNeteaseRomanizationText(romanizationText: string) {
  return parseNeteasePlainLrcText(romanizationText)
}

function mergeNeteaseLyricAssist(
  lines: TimedLyricLine[],
  translations: TimedLyricLine[],
  romanizations: TimedLyricLine[],
) {
  if (lines.length === 0 || (translations.length === 0 && romanizations.length === 0)) {
    return lines
  }

  return lines.map((line) => {
    const translation = findNearestTranslation(line.time, translations)
    const romanization = findNearestTranslation(line.time, romanizations)

    if (!translation && !romanization) {
      return line
    }

    return {
      ...line,
      translation: translation?.text,
      romanization: romanization?.text,
    }
  })
}

function findNearestTranslation(time: number, translations: TimedLyricLine[]) {
  const maxDeltaSeconds = 0.35
  let bestMatch: TimedLyricLine | null = null
  let bestDelta = Number.POSITIVE_INFINITY

  for (const translation of translations) {
    const delta = Math.abs(translation.time - time)

    if (delta < bestDelta) {
      bestDelta = delta
      bestMatch = translation
    }

    if (translation.time - time > maxDeltaSeconds) {
      break
    }
  }

  return bestMatch && bestDelta <= maxDeltaSeconds ? bestMatch : null
}

function parseNeteaseLrcTimestamp(match: RegExpMatchArray) {
  const minutes = Number(match[1] ?? 0)
  const seconds = Number(match[2] ?? 0)
  const milliseconds = Number((match[3] ?? '0').padEnd(3, '0'))

  return minutes * 60 + seconds + milliseconds / 1000
}

function parseNeteaseKlyricLine(line: string): TimedLyricLine[] {
  const lineMatch = line.match(/^\[(\d+),(\d+)](.+)$/)

  if (!lineMatch) {
    return []
  }

  const lineStartMs = Number(lineMatch[1])
  const lineDurationMs = Number(lineMatch[2])
  const content = lineMatch[3] ?? ''

  if (!Number.isFinite(lineStartMs) || !Number.isFinite(lineDurationMs)) {
    return []
  }

  const words = [...content.matchAll(/\((\d+),(\d+)(?:,\d+)?\)([^(]*)/g)]
    .map((match) => {
      const wordOffsetMs = Number(match[1])
      const durationMs = Number(match[2])
      const text = match[3] ?? ''
      const startMs = lineStartMs + wordOffsetMs

      return {
        text,
        start: startMs / 1000,
        end: (startMs + durationMs) / 1000,
      }
    })
    .filter((word) => word.text.length > 0 && Number.isFinite(word.start) && Number.isFinite(word.end) && word.end > word.start)
  const text = words.map((word) => word.text).join('').trim()

  if (!text || words.length === 0) {
    return []
  }

  return [
    {
      time: lineStartMs / 1000,
      duration: lineDurationMs / 1000,
      text,
      words,
    },
  ]
}

function parseNeteaseYrcText(yrcText: string): TimedLyricLine[] {
  if (!yrcText.trim()) {
    return []
  }

  return yrcText
    .split(/\r?\n/)
    .flatMap((line) => parseNeteaseYrcLine(line))
    .sort((a, b) => a.time - b.time)
}

function parseNeteaseYrcLine(line: string): TimedLyricLine[] {
  const lineMatch = line.match(/^\[(\d+),(\d+)](.+)$/)

  if (!lineMatch) {
    return []
  }

  const lineStartMs = Number(lineMatch[1])
  const lineDurationMs = Number(lineMatch[2])
  const content = lineMatch[3] ?? ''

  if (!Number.isFinite(lineStartMs) || !Number.isFinite(lineDurationMs)) {
    return []
  }

  const words = [...content.matchAll(/(?:\((\d+),(\d+)(?:,\d+)?\)|<(\d+),(\d+)(?:,\d+)?>)([^<(]*)/g)]
    .map((match) => {
      const rawStartMs = Number(match[1] ?? match[3])
      const durationMs = Number(match[2] ?? match[4])
      const startMs = rawStartMs >= lineStartMs ? rawStartMs : lineStartMs + rawStartMs
      const text = match[5] ?? ''

      return {
        text,
        start: startMs / 1000,
        end: (startMs + durationMs) / 1000,
      }
    })
    .filter((word) => word.text.length > 0 && Number.isFinite(word.start) && Number.isFinite(word.end) && word.end > word.start)
  const text = words.map((word) => word.text).join('').trim()

  if (!text || words.length === 0) {
    return []
  }

  return [
    {
      time: lineStartMs / 1000,
      duration: lineDurationMs / 1000,
      text,
      words,
    },
  ]
}

function neteasePlaybackRequirement(fee: unknown): PlaybackRequirement | null | undefined {
  // 8允许普通账号播放，4要求单独购买。
  switch (String(fee)) {
    case '1': return 'vip'
    case '4': return 'purchase'
    case '0':
    case '8': return null
  }
}

function normalizeNeteaseSong(value: unknown): Track | null {
  const song = asRecord(value)
  const rawId = song.id
  const id = typeof rawId === 'number' || typeof rawId === 'string' ? String(rawId) : ''

  if (!id) {
    return null
  }

  const album = asRecord(song.al ?? song.album)
  const artists = Array.isArray(song.ar) ? song.ar : Array.isArray(song.artists) ? song.artists : []
  const firstArtist = asRecord(artists[0])
  const privilege = asRecord(song.privilege)
  const playbackRequirement = neteasePlaybackRequirement(song.fee ?? privilege.fee)
  const now = new Date().toISOString()

  return {
    id: `netease:${id}`,
    source: 'netease',
    title: typeof song.name === 'string' ? song.name : '未知歌曲',
    artist: artists.map((artist) => asRecord(artist).name).filter((name): name is string => typeof name === 'string' && Boolean(name.trim())).join(' / ') || '未知歌手',
    album: typeof album.name === 'string' ? album.name : '未知专辑',
    duration: typeof song.dt === 'number' ? Math.max(0, Math.round(song.dt / 1000)) : typeof song.duration === 'number' ? Math.max(0, Math.round(song.duration / 1000)) : 0,
    audioUrl: '',
    coverUrl: pickNeteaseCoverUrl(album, firstArtist),
    format: 'mp3',
    neteaseId: id,
    playbackRequirement: playbackRequirement ?? undefined,
    playbackMembership: playbackRequirement === 'vip' ? membershipFromPlaybackMessage('netease', privilege.message ?? song.message) : undefined,
    createdAt: now,
    updatedAt: now,
  }
}

function neteasePrivileges(value: unknown) {
  return new Map((Array.isArray(value) ? value : []).map((item) => {
    const privilege = asRecord(item)
    return [String(privilege.id), privilege] as const
  }))
}

async function normalizeNeteaseRecommendations(values: unknown[], privileges: unknown, cookie: string) {
  const initial = neteasePrivileges(privileges)
  const songs = values.map((value) => {
    const item = asRecord(value)
    const song = asRecord(item.song ?? value)
    return { ...song, privilege: { ...initial.get(String(song.id)), ...asRecord(item.privilege), ...asRecord(song.privilege) } } as Record<string, unknown>
  })
  const missing = [...new Set(songs.filter((song) => neteasePlaybackRequirement(song.fee ?? asRecord(song.privilege).fee) === undefined)
    .map((song) => String(song.id)).filter((id) => /^[1-9][0-9]*$/.test(id)))].slice(0, 60)
  if (missing.length) {
    try {
      const ids = missing.join(',')
      const response = await requestNeteaseCatalog('/song/detail?ids=' + ids, enhancedNeteaseApi.song_detail, cookie, { ids }, AbortSignal.timeout(2500))
      const body = asRecord(response.body)
      const full = neteasePrivileges(body.privileges)
      const details = neteasePrivileges(body.songs)
      const requested = new Set(missing)
      for (const song of songs) {
        const id = String(song.id)
        if (!requested.has(id)) continue
        const privilege = asRecord(song.privilege)
        if (neteasePlaybackRequirement(song.fee ?? privilege.fee) !== undefined) continue
        song.fee = full.get(id)?.fee ?? details.get(id)?.fee ?? song.fee
        song.privilege = { ...privilege, ...full.get(id) }
      }
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') throw error
      reportPlatformFailure('netease-recommendation-rights', error)
    }
  }
  return songs.map(normalizeNeteaseSong).filter((song): song is Track => Boolean(song))
}

function normalizeNeteaseSearchResponse(body: unknown) {
  const result = asRecord(asRecord(body).result)
  const songs = Array.isArray(result.songs) ? result.songs : []

  return songs.map(normalizeNeteaseSong).filter((track): track is Track => Boolean(track))
}

function pickNeteaseCoverUrl(album: Record<string, unknown>, firstArtist: Record<string, unknown>) {
  for (const value of [
    album.picUrl,
    album.blurPicUrl,
    album.pic,
    album.cover,
    firstArtist.picUrl,
    firstArtist.img1v1Url,
  ]) {
    if (typeof value === 'string' && value.trim()) {
      return value
    }
  }

  return null
}

function logNeteaseLyricFallback(
  neteaseId: string,
  payload: {
    hasYrc: boolean
    hasKlyric: boolean
    hasLrc: boolean
    yrcLength: number
    klyricLength: number
  },
) {
  console.info('[auralis:netease-lyric-fallback]')
}

function normalizeNeteasePlaylist(value: unknown, ownerUserId: string): RemoteList | null {
  const playlist = asRecord(value)
  const rawId = playlist.id
  const listId = typeof rawId === 'number' || typeof rawId === 'string' ? String(rawId) : ''

  if (!listId) {
    return null
  }

  const creator = playlist.userId ?? asRecord(playlist.creator).userId
  const providerOwnerUserId = creator == null ? null : String(creator)
  return {
    provider: 'netease',
    providerPlaylistId: listId,
    providerOwnerUserId,
    globalCollectionId: null,
    title: firstString(playlist.name) || '网易云歌单',
    description: firstString(playlist.description) || '',
    coverUrl: firstString(playlist.coverImgUrl, playlist.picUrl) || null,
    trackCount: Number(playlist.trackCount) || 0,
    isFavorite: providerOwnerUserId === ownerUserId && Number(playlist.specialType) === 5,
  }
}

function normalizeNeteaseRemoteTrack(value: unknown): RemotePlaylist['tracks'][number] | null {
  const track = normalizeNeteaseSong(value)

  if (!track?.neteaseId) {
    return null
  }

  return {
    id: track.id,
    source: 'netease',
    title: track.title,
    artist: track.artist,
    album: track.album,
    duration: track.duration,
    coverUrl: track.coverUrl,
    neteaseId: track.neteaseId,
    playbackRequirement: track.playbackRequirement,
  }
}

function dedupeTracks(tracks: Track[]) {
  const seen = new Set<string>()

  return tracks.filter((track) => {
    const key = track.neteaseId ?? track.id

    if (seen.has(key)) {
      return false
    }

    seen.add(key)
    return true
  })
}

function buildCookie(cookies: string[]) {
  return cookies
    .map((cookie) => cookie.split(';')[0]?.trim())
    .filter((cookie): cookie is string => Boolean(cookie))
    .join('; ')
}

function getNeteaseQrCookie(key: string) {
  const entry = qrLoginCookieByKey.get(key)
  return entry && entry.expiresAt > Date.now() ? entry.cookie : ''
}

function storeNeteaseQrCookies(key: string, cookies: string[]) {
  const nextCookie = mergeCookieTexts(getNeteaseQrCookie(key), buildCookie(cookies))

  if (nextCookie) {
    const now = Date.now()
    for (const [id, entry] of qrLoginCookieByKey) {
      if (entry.expiresAt <= now) qrLoginCookieByKey.delete(id)
    }
    qrLoginCookieByKey.set(key, { cookie: nextCookie, expiresAt: now + 5 * 60_000 })
    console.info(
      '[auralis:netease-qr-cookie]')
  }
}

function mergeCookieTexts(...cookieTexts: string[]) {
  const cookieMap = new Map<string, string>()

  cookieTexts
    .flatMap((cookieText) => cookieText.split(';'))
    .map((part) => part.trim())
    .filter(Boolean)
    .forEach((part) => {
      const separatorIndex = part.indexOf('=')

      if (separatorIndex <= 0) {
        return
      }

      const name = part.slice(0, separatorIndex)

      if (isCookieAttributeName(name)) {
        return
      }

      cookieMap.set(name, part.slice(separatorIndex + 1))
    })

  return Array.from(cookieMap.entries()).map(([key, value]) => `${key}=${value}`).join('; ')
}

function isCookieAttributeName(name: string) {
  return ['path', 'expires', 'max-age', 'domain', 'secure', 'httponly', 'samesite'].includes(name.toLowerCase())
}

function readSetCookies(headers: Headers) {
  const getSetCookie = (headers as Headers & { getSetCookie?: () => string[] }).getSetCookie

  if (getSetCookie) {
    return getSetCookie.call(headers)
  }

  const cookie = headers.get('set-cookie')
  return cookie ? [cookie] : []
}

function assertMobile(mobile: string) {
  if (!/^1\d{10}$/.test(mobile.trim())) {
    throw new Error('请输入正确的 11 位手机号')
  }
}

function pickNeteaseApiCode(body: unknown) {
  const record = asRecord(body)
  const code = record.code ?? asRecord(record.data).code

  return typeof code === 'number' || typeof code === 'string' ? code : null
}

function hasActiveNeteaseVip(body: unknown) {
  const records = collectRecords(body)

  return records.some((record) => {
    const vipType = firstPositiveNumber(record.vipType, record.viptype)
    const redVipLevel = firstPositiveNumber(record.redVipLevel, record.redvipLevel, record.redVipDynamicIconUrl ? 1 : 0)
    const vipLevel = firstPositiveNumber(record.vipLevel)
    const musicPackageLevel = firstPositiveNumber(record.musicPackageLevel, record.musicPackage)
    const isVip = record.isVip === true || record.vip === true
    const expireTime = firstPositiveNumber(record.expireTime, record.expiretime, record.endTime, record.vipExpireTime, record.vipExpire)

    return isVip || vipType > 0 || redVipLevel > 0 || vipLevel > 0 || musicPackageLevel > 0 || isFutureTimestamp(expireTime)
  })
}

function collectRecords(value: unknown, depth = 0): Record<string, unknown>[] {
  if (depth > 5 || value === null || typeof value !== 'object') {
    return []
  }

  if (Array.isArray(value)) {
    return value.flatMap((item) => collectRecords(item, depth + 1))
  }

  const record = value as Record<string, unknown>
  return [record, ...Object.values(record).flatMap((item) => collectRecords(item, depth + 1))]
}

function firstPositiveNumber(...values: unknown[]) {
  for (const value of values) {
    const numberValue = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : 0

    if (Number.isFinite(numberValue) && numberValue > 0) {
      return numberValue
    }
  }

  return 0
}

function isFutureTimestamp(value: number) {
  if (value <= 0) {
    return false
  }

  const timestamp = value < 10_000_000_000 ? value * 1000 : value
  return timestamp > Date.now()
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
}

function firstString(...values: unknown[]) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) {
      return value.trim()
    }
  }

  return undefined
}
