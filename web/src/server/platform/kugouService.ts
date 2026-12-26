import type { RemoteList } from '@/shared/contracts'
import { PlatformError, platformFetch, rejectedPlatformCredential, isRejectedPlatformCredential, reportPlatformFailure } from './request'
import { explicitPlaybackRestriction, sourceUnavailable } from './playbackErrors'
import { kugouFailure } from './kugouErrors'
import { getQualityOption, qualityCandidates, type MusicMembership, type PlaybackQuality } from '@/shared/lib/playbackQuality'
import { membershipFromPlaybackMessage } from '@/shared/lib/trackContract'
import crypto from 'node:crypto'
import zlib from 'node:zlib'
import type {
  KugouLyricsResult,
  KugouCaptchaResult,
  KugouCodeLoginResult,
  KugouRankCard,
  KugouRemotePlaylistTrack,
  KugouSearchTrack,
  KugouVerifyInfoResult,
  KugouVerifyUserParams,
  KugouVerifyUserResult,
  TimedLyricLine,
  Track,
} from '@/shared/types'

const KUGOU_PLATFORM = 'lite'
const APP_ID = 3116
const CLIENT_VERSION = 11440
const ANDROID_SIGN_SALT = 'LnT6xpN3khm36zse0QzvmgTZ3waWdRSA'
const PARAM_KEY_SALT = 'LnT6xpN3khm36zse0QzvmgTZ3waWdRSA'
const TOKEN_REFRESH_AES_KEY = 'c24f74ca2820225badc01946dba4fdf7'
const TOKEN_REFRESH_AES_IV = 'adc01946dba4fdf7'
const LITE_T2_AES_KEY = 'fd14b35e3f81af3817a20ae7adae7020'
const LITE_T2_AES_IV = '17a20ae7adae7020'
const LITE_T1_AES_KEY = '5e4ef500e9597fe004bd09a46d8add98'
const LITE_T1_AES_IV = '04bd09a46d8add98'
const KUGOU_PLAYLIST_TRACK_PAGE_SIZE = 500
const KUGOU_USER_PLAYLIST_TYPES = [0, 1, 2]
const LITE_PLAY_PAGE_ID = 967177915
const LITE_PLAY_PPAGE_ID = '356753938,823673182,967485191'
const LITE_PLAY_PID = 411
const KRC_XOR_KEY = Buffer.from([64, 71, 97, 119, 94, 50, 116, 71, 81, 54, 49, 45, 206, 210, 110, 105])
const PUBLIC_RSA_KEY = [
  '-----BEGIN PUBLIC KEY-----',
  'MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDECi0Np2UR87scwrvTr72L6oO01rBbbBPriSDFPxr3Z5syug0O24QyQO8bg27+0+4kBzTBTBOZ/WWU0WryL1JSXRTXLgFVxtzIY41Pe7lPOgsfTCn5kZcvKhYKJesKnnJDNr5/abvTGf+rHG3YRwsCHcQ08/q6ifSioBszvb3QiwIDAQAB',
  '-----END PUBLIC KEY-----',
].join('\n')
const VERIFY_SIMULATE_RSA_KEY = [
  '-----BEGIN PUBLIC KEY-----',
  'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAoW2+Ylo8ALePSQTP0xBF',
  'lFmEOHvBD9tS+s7DBlfKEu3RzzvZTaX1JtYbX4+AVUqj6ARz8IM+CKByqGFvbHN/',
  'W64XxNI+q7z36ajCL3VTJ2W5G9MCJitc6oGbire4NQfhaEq0nC+hxBWQvCbIFflA',
  '2ItrLUbSU7z1bHA/a+jlQm4OWvY+IKnTryOJTPuT1yNOVjbJ8wBLKy2DgQr9pPqW',
  'PmEQtGpR5IM9V8Kao6PaSdKYOWGbX3i2+RzIKhvZUxxtJwdVbqPlDPlW9h4/xIBc',
  '56Lgvr4aIl8nFtwbj4UJVUTFuGrs0tY9H/tXvZ22dUCKuGxW/gW7ZF+gXz6vHtYa',
  'rQIDAQAB',
  '-----END PUBLIC KEY-----',
].join('\n')
const VERIFY_SIMULATE_AES_IV = 'kugousecurity123'

interface KugouResponse {
  httpStatus?: number
  status: number
  body: Record<string, unknown>
  cookies: string[]
  headers?: Record<string, string>
}

interface KugouDevice {
  dfid: string
  guid: string
  mid: string
  dev: string
  mac: string
  webgl: string
  platform: string
}

interface ConceptVipState {
  hasConceptVip: boolean
  conceptVipType: number
  productType: string
  expireTime: string
  isPaidVip: boolean
}

const device = createDevice()

// sendKugouCaptcha 调用酷狗短信验证码接口。
export async function sendKugouCaptcha(mobile: string): Promise<KugouCaptchaResult> {
  assertMobile(mobile)

  const response = await kugouRequest({
    baseURL: 'https://loginservice.kugou.com',
    url: '/v7/send_mobile_code',
    method: 'POST',
    data: {
      businessid: 5,
      mobile,
      plat: 3,
    },
    cookie: { mid: device.mid },
    preserveCookie: true,
    allowStatusError: true,
  })

  const details = kugouDetails('kugou-sms-send', response.body, response.httpStatus)
  const errorCode = details.upstreamCode

  if (errorCode === 20028 && response.headers?.ssaCode) {
    const simulate = await generateSidEdt({
      dfid: device.dfid,
      mid: device.mid,
      userid: 0,
      webgl: device.webgl,
    })

    return {
      ok: false,
      message: '酷狗要求先完成安全验证。',
      requiresVerification: true,
      ssaCode: response.headers.ssaCode,
      sid: simulate.sid,
      edt: simulate.edt,
    }
  }

  if (response.status !== 200 || details.upstreamState === 0) {
    throw kugouFailure(details)
  }

  return {
    ok: response.status === 200,
    message: pickMessage(response.body) ?? '验证码已发送，请查看手机短信。',
  }
}

// loginKugouByCode 使用手机号和短信验证码登录酷狗。
// getKugouVerifyInfo 使用酷狗返回的 ssaCode 获取本次安全验证配置。
export async function getKugouVerifyInfo(eventId: string): Promise<KugouVerifyInfoResult> {
  const normalizedEventId = eventId.trim()

  if (!normalizedEventId) {
    throw new Error('缺少酷狗安全验证事件 id')
  }

  const response = await kugouRequest({
    baseURL: 'https://gateway.kugou.com',
    url: '/verifyservice/v3/get_verify_info',
    method: 'POST',
    data: {
      eventid: normalizedEventId,
      userid: 0,
      platid: 2,
      rtype: 1,
      wasm: 1,
      i: '',
      sid: '',
      edt: '',
    },
    cookie: withDeviceCookie(),
  })
  const data = pickObject(response.body, ['data']) ?? response.body

  return {
    eventId: normalizedEventId,
    vType: pickNumber(data, ['v_type', 'vType', 'type', 'verify_type', 'captcha_type']) ?? 23,
    txAppId: pickString(data, ['txappid', 'tx_appid', 'appid', 'captcha_appid', 'txAppId']),
    raw: sanitizeForDiagnostic(response.body) as Record<string, unknown>,
  }
}

// verifyKugouUserInfo 提交用户已经完成的安全验证结果，不自动绕过验证码。
export async function verifyKugouUserInfo(params: KugouVerifyUserParams): Promise<KugouVerifyUserResult> {
  const eventId = params.eventId.trim()
  const verifyCode = params.verifyCode.trim()
  const vType = Number(params.vType)

  if (!eventId) {
    throw new Error('缺少酷狗安全验证事件 id')
  }

  if (!verifyCode) {
    throw new Error('缺少安全验证结果')
  }

  const encryptedPayload = vType === 32 ? aesEncryptWithRandomKey({ code: verifyCode }) : aesEncryptWithRandomKey({})
  const data: Record<string, unknown> = {
    eventid: eventId,
    userid: 0,
    platid: 2,
    v_type: vType,
    wasm: 1,
    i: '',
    sid: params.sid ? decodeURIComponent(params.sid) : '',
    edt: params.edt ? decodeURIComponent(params.edt) : '',
    pk: rsaNoPaddingEncrypt({ key: encryptedPayload.key }),
    params: encryptedPayload.value,
  }

  if (vType === 32) {
    data.code = decodeURIComponent(verifyCode)
  } else {
    data.verifycode = decodeURIComponent(verifyCode)
  }

  const response = await kugouRequest({
    baseURL: 'https://verifyservice.kugou.com',
    url: '/v4/verify_user_info',
    method: 'POST',
    data,
    params: {
      clientver: 11510,
    },
    cookie: withDeviceCookie(),
  })

  if (pickNumber(response.body, ['status']) === 0) {
    throw new PlatformError(400, 'CHALLENGE_REJECTED', '酷狗拒绝了这次滑块验证，请重新打开滑块。', kugouDetails('kugou-challenge-submit', response.body, response.httpStatus))
  }

  return {
    ok: response.status === 200,
    message: pickMessage(response.body) ?? '安全验证已通过，可以重新发送短信验证码。',
  }
}

export async function loginKugouByCode(mobile: string, code: string): Promise<KugouCodeLoginResult> {
  assertMobile(mobile)

  if (!/^\d{4,8}$/.test(code.trim())) {
    throw new Error('请输入正确的短信验证码')
  }

  const dateTime = Date.now()
  const encryptedPayload = aesEncryptWithRandomKey({ mobile, code: code.trim() })
  const maskedMobile = `${mobile.slice(0, 2)}*****${mobile.slice(10, 11)}`
  const loginTrace = createLiteLoginTrace(dateTime)
  const data = {
    plat: 1,
    support_multi: 1,
    t1: loginTrace.t1,
    t2: loginTrace.t2,
    clienttime_ms: dateTime,
    mobile: maskedMobile,
    key: signParamsKey(dateTime),
    pk: rsaNoPaddingEncrypt({ clienttime_ms: dateTime, key: encryptedPayload.key }).toUpperCase(),
    params: encryptedPayload.value,
    dfid: device.dfid,
    dev: device.dev,
    gitversion: '5f0b7c4',
  }

  const response = await kugouRequest({
    baseURL: 'https://loginserviceretry.kugou.com',
    url: '/v7/login_by_verifycode',
    method: 'POST',
    data,
    cookie: withDeviceCookie(),
    headers: {
      'support-calm': '1',
      'User-Agent': 'Android16-1070-11440-130-0-LOGIN-wifi',
    },
  })

  const status = pickNumber(response.body, ['status'])

  if (status !== 1) {
    throw kugouFailure(kugouDetails('kugou-sms-login', response.body, response.httpStatus))
  }

  const dataBody = pickObject(response.body, ['data']) ?? {}
  const secuParams = pickString(dataBody, ['secu_params'])
  const tokenPayload = secuParams ? aesDecrypt(secuParams, encryptedPayload.key) : {}
  const mergedData = { ...dataBody, ...tokenPayload }
  const token = pickString(mergedData, ['token'])
  const userId = String(pickString(mergedData, ['userid']) ?? pickNumber(mergedData, ['userid']) ?? '')

  if (!token || !userId) {
    throw new PlatformError(502, 'PLATFORM_IDENTITY_UNAVAILABLE', '酷狗没有返回完整的账号授权信息，请重新授权。', kugouDetails('kugou-sms-login', response.body, response.httpStatus))
  }

  const cookie = buildCookie(response.cookies, {
    dfid: device.dfid,
    KUGOU_API_PLATFORM: device.platform,
    KUGOU_API_GUID: device.guid,
    KUGOU_API_MID: device.mid,
    KUGOU_API_MAC: device.mac,
    KUGOU_API_DEV: device.dev,
    KUGOU_API_WEBGL: device.webgl,
    token,
    userid: userId,
    t1: pickString(mergedData, ['t1']),
    vip_type: pickString(mergedData, ['vip_type']) ?? '0',
    vip_token: pickString(mergedData, ['vip_token']) ?? '',
  })
  const refreshedCookie = await refreshKugouCookieText(cookie)
  const profileFromLogin = pickKugouUserProfile(mergedData)
  const profile = profileFromLogin.avatarUrl ? profileFromLogin : await getKugouUserProfile(refreshedCookie, userId, profileFromLogin)

  return {
    cookie: refreshedCookie,
    userId,
    nickname: profile.nickname,
    avatarUrl: profile.avatarUrl,
    message: '登录成功，已保存酷狗认证信息。',
  }
}

async function getKugouUserProfile(
  cookieText: string,
  userId: string,
  fallback: Pick<KugouCodeLoginResult, 'nickname' | 'avatarUrl'> = {},
): Promise<Pick<KugouCodeLoginResult, 'nickname' | 'avatarUrl'>> {
  try {
    const response = await kugouRequest({
      baseURL: 'https://gateway.kugou.com',
      url: '/v1/user_info',
      method: 'GET',
      params: {
        userid: userId,
        clienttime: Math.floor(Date.now() / 1000),
        clientver: CLIENT_VERSION,
        appid: APP_ID,
      },
      cookie: parseCookieText(cookieText),
      headers: {
        'x-router': 'user.kugou.com',
      },
    })

    return {
      nickname: fallback.nickname ?? pickKugouUserProfile(response.body).nickname,
      avatarUrl: fallback.avatarUrl ?? pickKugouUserProfile(response.body).avatarUrl,
    }
  } catch {
    return fallback
  }
}

function pickKugouUserProfile(source: unknown): Pick<KugouCodeLoginResult, 'nickname' | 'avatarUrl'> {
  const nickname = pickString(source, [
    'nickname',
    'nick_name',
    'username',
    'user_name',
    'data.nickname',
    'data.nick_name',
    'data.username',
    'data.user_name',
    'data.userinfo.nickname',
    'data.userinfo.nick_name',
    'data.info.nickname',
    'data.info.nick_name',
  ])
  const avatarUrl = normalizeKugouAvatarUrl(
    pickString(source, [
      'avatar',
      'avatarUrl',
      'avatar_url',
      'icon',
      'pic',
      'userpic',
      'img',
      'data.avatar',
      'data.avatarUrl',
      'data.avatar_url',
      'data.icon',
      'data.pic',
      'data.userpic',
      'data.img',
      'data.userinfo.avatar',
      'data.userinfo.avatar_url',
      'data.userinfo.pic',
      'data.info.avatar',
      'data.info.avatar_url',
      'data.info.pic',
    ]),
  )

  return {
    nickname: nickname ?? undefined,
    avatarUrl,
  }
}

function normalizeKugouAvatarUrl(value: string | null) {
  if (!value) {
    return null
  }

  if (value.startsWith('//')) {
    return `https:${value}`
  }

  if (value.startsWith('http://') || value.startsWith('https://') || value.startsWith('data:')) {
    return value
  }

  return null
}

// searchKugouTracks 调用酷狗单曲搜索接口，并把结果归一化成 renderer 好用的轻量歌曲模型。
export async function searchKugouTracks(normalizedKeyword: string, cookieText: string, page: number, limit: number) {
  const response = await kugouRequest({
    baseURL: 'https://gateway.kugou.com',
    url: '/v3/search/song',
    method: 'GET',
    params: {
      albumhide: 0,
      iscorrection: 1,
      keyword: normalizedKeyword,
      nocollect: 0,
      page,
      pagesize: limit,
      platform: 'AndroidFilter',
    },
    cookie: withDeviceCookie(parseCookieText(cookieText)),
    headers: {
      'x-router': 'complexsearch.kugou.com',
    },
  })

  const body = response.body
  const raw = extractSearchItems(body)
  const total = pickNumber(body, ['data.total', 'data.total_count', 'total'])
  const tracks = raw?.map(normalizeSearchTrack).filter((track): track is KugouSearchTrack => Boolean(track)) ?? []
  if (pickNumber(body, ['status']) === 0 || (!raw && total !== 0) || (raw?.length && !tracks.length)) {
    throw new PlatformError(502, 'PLATFORM_INVALID_RESPONSE', '酷狗未返回有效的搜索结果')
  }
  return {
    tracks, rawCount: raw?.length ?? 0, total,
    hasMore: pickByPath(body, 'data.has_more') ?? pickByPath(body, 'data.hasMore') ?? pickByPath(body, 'data.more'),
  }
}

// resolveKugouTrack 在真正播放前动态解析酷狗歌曲播放地址。
// 酷狗播放 URL 可能会过期，所以不要在搜索阶段提前解析。
export async function resolveKugouTrack(track: Track, cookieText: string, quality?: PlaybackQuality): Promise<Track> {
  if (track.audioUrl && track.source !== 'kugou') {
    return track
  }

  if (!track.kugouHash) {
    throw new Error('这首歌缺少酷狗 hash，无法解析播放地址')
  }

  const cookie = parseCookieText(cookieText)
  const { response, hasVip } = await resolveKugouPlayableUrl(track, cookie, quality)
  const audioInfo = extractFirstObject(response.body)
  const [primary, ...audioBackupUrls] = explicitPlayableUrls(response.body)
  const audioUrl = primary ?? findPlayableUrlDeep(response.body)

  if (!audioUrl) {
    logKugouUrlDiagnostic(response.body, track)
    const requirement = kugouPlaybackRequirement(audioInfo)
    const details = kugouDetails('kugou-source', response.body, response.httpStatus)
    const failure = kugouSourceRestriction(response.body) ?? sourceUnavailable('kugou',
      requirement === undefined ? track.playbackRequirement : requirement, hasVip, track.playbackMembership)
    throw new PlatformError(failure.status, failure.code, failure.message, details)
  }

  return {
    ...track,
    audioUrl,
    audioBackupUrls,
    resolvedQuality: kugouAudioQuality(response.body),
    coverUrl: track.coverUrl ?? pickCoverUrl(audioInfo),
    duration: normalizeDurationSeconds(track.duration || pickNumber(audioInfo, ['duration', 'timelen']) || 0),
    updatedAt: new Date().toISOString(),
  }
}

function kugouAudioQuality(body: Record<string, unknown>) {
  const audio = extractFirstObject(body)
  for (const item of [audio, body]) {
    const quality = getQualityOption('kugou', String(item.quality ?? ''))?.id
    if (quality) return quality
    const rate = pickNumber(item, ['bitrate', 'bit_rate', 'bitRate'])
    if (rate === 128 || rate === 128000) return '128'
    if (rate === 320 || rate === 320000) return '320'
  }
}

async function resolveKugouPlayableUrl(track: Track, cookie: Record<string, string>, quality?: PlaybackQuality) {
  async function requestSource(credential: Record<string, string>) {
    const hasVip = getVipCookieState(credential).isVip
    const candidates = quality ? qualityCandidates('kugou', quality) : undefined
    let fallback: { response: KugouResponse; quality: PlaybackQuality } | undefined
    if (hasVip) {
      const levels: readonly (PlaybackQuality | undefined)[] = candidates ?? [undefined]
      for (const level of levels) {
        if (fallback && fallback.quality === level) return { response: fallback.response, hasVip }
        try {
          const response = await kugouVipSongUrlRequest(track, credential, level ? [level] : undefined)
          const actual = kugouAudioQuality(response.body)
          if (!candidates || !actual || actual === level) return { response, hasVip }
          if (candidates.includes(actual) && (!fallback || candidates.indexOf(actual) < candidates.indexOf(fallback.quality))) {
            fallback = { response, quality: actual }
          }
        } catch (error) {
          if (isRejectedPlatformCredential(error) || (error instanceof Error && error.name === 'AbortError')) throw error
          reportPlatformFailure('kugou-vip-source', error)
        }
      }
    }
    if (candidates?.includes('320')) {
      try {
        const response = await kugouSongUrlRequest(track, credential, 320)
        if (explicitPlayableUrls(response.body).length) return { response, hasVip }
      } catch (error) {
        if (isRejectedPlatformCredential(error) || (error instanceof Error && error.name === 'AbortError')) throw error
      }
    }
    return { response: await kugouSongUrlRequest(track, credential), hasVip }
  }

  try {
    return await requestSource(cookie)
  } catch (error) {
    if (!isRejectedPlatformCredential(error)) throw error
    const refreshed = await refreshKugouCookie(cookie)
    if (refreshed.token === cookie.token && refreshed.vip_token === cookie.vip_token) throw error
    return requestSource(refreshed)
  }
}

// getKugouLyrics 自动获取酷狗 LRC 歌词。
// 只有找不到歌词时返回 null。请求失败由歌词界面单独处理。
export async function getKugouLyrics(track: Track, cookieText: string): Promise<KugouLyricsResult | null> {
  if (track.source !== 'kugou' || !track.kugouHash) {
    return null
  }

  const cookie = parseCookieText(cookieText)

  const searchResponse = await searchKugouLyricWithFallback(track, cookie)
  const lyricCandidate = extractLyricCandidate(searchResponse.body)
  if (!lyricCandidate) {
    logKugouLyricDiagnostic('search-empty', searchResponse.body, track)
    return null
  }
  let krcError: unknown
  try {
    const krcResponse = await kugouLyricDownloadRequest(lyricCandidate, cookie, track, 'krc')
    logKugouLyricFormatDiagnostic('krc-probe', krcResponse.body, track)
    const krcLyrics = extractKrcLyrics(krcResponse.body, track)
    if (krcLyrics) return krcLyrics
  } catch (error) {
    if (isRejectedPlatformCredential(error) || (error instanceof Error && error.name === 'AbortError')) throw error
    krcError = error
    reportPlatformFailure('kugou-lyrics-krc', error)
  }
  const lyricResponse = await kugouLyricDownloadRequest(lyricCandidate, cookie, track, 'lrc')
  const lyricText = extractLyricText(lyricResponse.body)
  if (lyricText) return { kind: 'lrc', raw: lyricText }
  if (krcError) throw krcError
  logKugouLyricDiagnostic('download-empty', lyricResponse.body, track)
  return null
}

export async function getKugouDailyRecommend(cookieText: string): Promise<KugouSearchTrack[]> {
  const cookie = parseCookieText(cookieText)
  const response = await kugouRequest({
    baseURL: 'https://gateway.kugou.com',
    url: '/everyday_song_recommend',
    method: 'POST',
    data: {
      platform: 'android',
      userid: cookie.userid || '0',
    },
    cookie,
    headers: {
      'x-router': 'everydayrec.service.kugou.com',
    },
    allowStatusError: true,
  })

  return extractMusicItems(response.body).map(normalizeSearchTrack).filter((track): track is KugouSearchTrack => Boolean(track))
}

export async function getKugouTopCardSongs(cardId: number, cookieText: string, pageSize = 30): Promise<KugouSearchTrack[]> {
  const normalizedCardId = Number.isFinite(cardId) ? cardId : 3006
  const normalizedPageSize = Number.isFinite(pageSize) ? Math.min(Math.max(Math.round(pageSize), 1), 60) : 30
  const cookie = withDeviceCookie(parseCookieText(cookieText))

  const response = await kugouRequest({
    baseURL: 'https://gateway.kugou.com',
    url: '/youth/v1/song/single_card_recommend',
    method: 'POST',
    params: {
      card_id: normalizedCardId,
      area_code: 1,
      platform: 'ios',
      module_id: 1,
      ver: 'v2',
      pagesize: normalizedPageSize,
      clientver: 11490,
    },
    data: {
      tagid: '',
      u_info: '',
      source_mixsong: '',
    },
    cookie,
  })

  if (pickNumber(response.body, ['status']) === 0 || !Object.keys(response.body).length) {
    throw new PlatformError(502, 'PLATFORM_INVALID_RESPONSE', '酷狗未返回有效的推荐内容')
  }
  const musicItems = extractMusicItems(response.body)
  const tracks = musicItems.map(normalizeSearchTrack).filter((track): track is KugouSearchTrack => Boolean(track))

  logKugouTopCardDiagnostic(normalizedCardId, normalizedPageSize, response, musicItems, tracks)

  return tracks
}

export async function getKugouRankCards(cookieText: string): Promise<KugouRankCard[]> {
  const response = await kugouRequest({
    baseURL: 'https://gateway.kugou.com',
    url: '/ocean/v6/rank/list',
    method: 'GET',
    params: {
      plat: 2,
      withsong: 1,
      parentid: 0,
    },
    cookie: parseCookieText(cookieText),
    allowStatusError: true,
  })

  return extractRankItems(response.body).map(normalizeRankCard).filter((card): card is KugouRankCard => Boolean(card)).slice(0, 12)
}

export async function getKugouRankSongs(rankId: string, rankCid: string | null, cookieText: string): Promise<KugouSearchTrack[]> {
  const normalizedRankId = rankId.trim()

  if (!normalizedRankId) {
    return []
  }

  const response = await kugouRequest({
    baseURL: 'https://gateway.kugou.com',
    url: '/openapi/kmr/v2/rank/audio',
    method: 'POST',
    data: {
      show_portrait_mv: 1,
      show_type_total: 1,
      filter_original_remarks: 1,
      area_code: 1,
      pagesize: 30,
      rank_cid: rankCid || 0,
      type: 1,
      page: 1,
      rank_id: normalizedRankId,
    },
    cookie: parseCookieText(cookieText),
    headers: {
      'kg-tid': '369',
    },
    allowStatusError: true,
  })

  return extractMusicItems(response.body).map(normalizeSearchTrack).filter((track): track is KugouSearchTrack => Boolean(track))
}

export async function getKugouUserPlaylists(cookieText: string, fallbackUserId?: string): Promise<RemoteList[]> {
  const cookie = withDeviceCookie(parseCookieText(cookieText))
  const userId = cookie.userid || cookie.user_id || fallbackUserId?.trim()

  if (!userId) {
    throw new Error('缺少酷狗用户 id，请重新登录后再同步歌单')
  }

  if (!/^\d+$/.test(userId)) {
    throw new Error('当前酷狗登录信息缺少真实用户 id，请重新登录后再同步歌单')
  }

  const groups = await Promise.all(KUGOU_USER_PLAYLIST_TYPES.map((type) => getKugouUserPlaylistItems(cookie, userId, type)))
  const lists = new Map<string, RemoteList>()
  for (const list of groups.flat()) {
    if (!lists.has(list.providerPlaylistId)) lists.set(list.providerPlaylistId, list)
  }
  return Array.from(lists.values())
}

function incompleteKugouList() {
  return new PlatformError(502, 'KUGOU_PLAYLIST_READ_FAILED', '酷狗未返回完整的歌单，请稍后重试')
}

async function getKugouUserPlaylistItems(cookie: Record<string, string>, userId: string, type: number) {
  const pageSize = 100
  const lists = new Map<string, RemoteList>()
  for (let page = 1; ; page++) {
    const response = await kugouRequest({
      baseURL: 'https://gateway.kugou.com',
      url: '/v7/get_all_list',
      method: 'POST',
      data: {
        userid: userId,
        token: cookie.token || '',
        total_ver: 979,
        type,
        page,
        pagesize: pageSize,
      },
      params: {
        plat: 1,
        userid: Number(userId),
        token: cookie.token || '',
      },
      cookie,
      headers: {
        'x-router': 'cloudlist.service.kugou.com',
      },
    })
    const items = extractPlaylistItems(response.body)
    for (const item of items) {
      const list = normalizeRemotePlaylist(item, userId)
      if (!list || lists.has(list.providerPlaylistId)) throw incompleteKugouList()
      lists.set(list.providerPlaylistId, list)
    }
    const total = pickNumber(response.body, ['data.total', 'data.total_count', 'total'])
    if (total != null ? lists.size >= total : items.length < pageSize) return Array.from(lists.values())
    if (!items.length) throw incompleteKugouList()
  }
}

export async function getKugouPlaylistTracks(playlist: RemoteList, cookieText: string) {
  const { globalCollectionId, providerPlaylistId, trackCount } = playlist
  if (globalCollectionId) {
    try {
      return await readKugouTrackPages(trackCount, (_, offset) =>
        getKugouPlaylistTrackPageByGlobalCollectionId(globalCollectionId, cookieText, offset))
    } catch (error) {
      if (!(error instanceof PlatformError) || error.code !== 'KUGOU_PLAYLIST_READ_FAILED') throw error
    }
  }
  return readKugouTrackPages(trackCount, (page) =>
    getKugouPlaylistTrackPageByListId(providerPlaylistId, cookieText, page))
}

async function readKugouTrackPages(
  expected: number,
  load: (page: number, offset: number) => Promise<KugouRemotePlaylistTrack[]>,
) {
  const tracks: KugouRemotePlaylistTrack[] = []
  const seen = new Set<string>()
  for (let page = 1; ; page++) {
    const items = await load(page, tracks.length)
    if (!items.length) {
      if (tracks.length < expected) throw incompleteKugouList()
      return tracks
    }
    const signature = JSON.stringify(items.map((track) => [track.kugouFileId, track.kugouHash]))
    if (seen.has(signature)) throw incompleteKugouList()
    seen.add(signature)
    tracks.push(...items)
    if (tracks.length >= expected && items.length < KUGOU_PLAYLIST_TRACK_PAGE_SIZE) return tracks
    if (tracks.length === expected) return tracks
  }
}

async function getKugouPlaylistTrackPageByListId(
  normalizedListId: string,
  cookieText: string,
  page: number,
): Promise<KugouRemotePlaylistTrack[]> {
  const cookie = withDeviceCookie(parseCookieText(cookieText))
  const response = await kugouRequest({
    baseURL: 'https://gateway.kugou.com',
    url: '/v4/get_list_all_file',
    method: 'POST',
    data: {
      listid: normalizedListId,
      userid: cookie.userid || '0',
      area_code: 1,
      show_relate_goods: 0,
      pagesize: KUGOU_PLAYLIST_TRACK_PAGE_SIZE,
      allplatform: 1,
      show_cover: 1,
      type: 0,
      token: cookie.token || '0',
      page,
    },
    cookie,
    headers: {
      'x-router': 'cloudlist.service.kugou.com',
    },
  })

  return kugouPlaylistPage(response.body)
}

async function getKugouPlaylistTrackPageByGlobalCollectionId(
  normalizedGlobalCollectionId: string,
  cookieText: string,
  beginIndex: number,
): Promise<KugouRemotePlaylistTrack[]> {
  const cookie = withDeviceCookie(parseCookieText(cookieText))
  const response = await kugouRequest({
    baseURL: 'https://gateway.kugou.com',
    url: '/pubsongs/v2/get_other_list_file_nofilt',
    method: 'GET',
    params: {
      area_code: 1,
      begin_idx: beginIndex,
      plat: 1,
      type: 1,
      mode: 1,
      personal_switch: 1,
      extend_fields: 'abtags,hot_cmt,popularization',
      pagesize: KUGOU_PLAYLIST_TRACK_PAGE_SIZE,
      global_collection_id: normalizedGlobalCollectionId,
    },
    cookie,
  })

  return kugouPlaylistPage(response.body)
}

function kugouPlaylistPage(body: Record<string, unknown>) {
  if (pickNumber(body, ['status']) === 0) throw incompleteKugouList()
  return extractMusicItems(body, true).map((item) => {
    const track = normalizeRemotePlaylistTrack(item)
    if (!track) throw incompleteKugouList()
    return track
  })
}

interface KugouLyricCandidate {
  id: string
  accesskey: string
}

async function kugouLyricSearchRequest(track: Track, cookie: Record<string, string>): Promise<KugouResponse> {
  const params: Record<string, string | number> = {
    album_audio_id: Number(track.kugouMixSongId ?? 0),
    appid: APP_ID,
    clientver: CLIENT_VERSION,
    duration: Math.round(track.duration || 0),
    hash: track.kugouHash?.toLowerCase() ?? '',
    keyword: buildLyricKeyword(track),
    lrctxt: 1,
    man: 'no',
  }
  params.signature = signatureAndroidParams(params, '')

  const requestUrl = new URL('/v1/search', 'https://lyrics.kugou.com')

  Object.entries(params).forEach(([key, value]) => {
    requestUrl.searchParams.set(key, String(value))
  })

  const response = await platformFetch(requestUrl, {
    method: 'GET',
    headers: {
      'User-Agent': 'Android15-1070-11083-46-0-DiscoveryDRADProtocol-wifi',
      Cookie: stringifyCookie(cookie),
    },
  })
  const text = await response.text()
  const body = parseJsonObject(text)
  const cookies = readSetCookies(response.headers)
  const status = response.ok ? 200 : 502

  if (!response.ok) {
    logKugouLyricHttpDiagnostic('search-http-error', response.status, body, track)
  }
  checkKugouLyricsResponse('kugou-lyrics-search', response, body, cookie)

  return { status, body, cookies }
}

async function searchKugouLyricWithFallback(track: Track, cookie: Record<string, string>): Promise<KugouResponse> {
  let primaryResponse: KugouResponse | undefined
  try {
    primaryResponse = await kugouLyricSearchRequest(track, cookie)
    if (extractLyricCandidate(primaryResponse.body) || !track.artist) return primaryResponse
  } catch (error) {
    if (!track.artist || isRejectedPlatformCredential(error) || (error instanceof Error && error.name === 'AbortError')) throw error
    reportPlatformFailure('kugou-lyrics-search', error)
  }

  const fallbackResponse = await kugouLyricSearchRequest({ ...track, artist: '' }, cookie)

  if (extractLyricCandidate(fallbackResponse.body)) {
    return fallbackResponse
  }

  return primaryResponse ?? fallbackResponse
}

async function kugouLyricDownloadRequest(
  candidate: KugouLyricCandidate,
  cookie: Record<string, string>,
  track: Track,
  format: 'krc' | 'lrc',
): Promise<KugouResponse> {
  const params: Record<string, string | number> = {
    dfid: cookie.dfid ?? '-',
    mid: cookie.KUGOU_API_MID ?? cookie.mid ?? device.mid,
    uuid: '-',
    appid: APP_ID,
    clientver: CLIENT_VERSION,
    clienttime: Math.floor(Date.now() / 1000),
    ...(cookie.token ? { token: cookie.token } : {}),
    ...(cookie.userid ? { userid: cookie.userid } : {}),
    ver: 1,
    client: 'android',
    id: candidate.id,
    accesskey: candidate.accesskey,
    fmt: format,
    charset: 'utf8',
  }
  params.signature = signatureAndroidParams(params, '')

  const requestUrl = new URL('/download', 'https://lyrics.kugou.com')

  Object.entries(params).forEach(([key, value]) => {
    requestUrl.searchParams.set(key, String(value))
  })

  const response = await platformFetch(requestUrl, {
    method: 'GET',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': 'Android15-1070-11083-46-0-DiscoveryDRADProtocol-wifi',
      dfid: String(params.dfid),
      clienttime: String(params.clienttime),
      mid: String(params.mid),
      'kg-rc': '1',
      'kg-thash': '5d816a0',
      'kg-rec': '1',
      'kg-rf': 'B9EDA08A64250DEFFBCADDEE00F8F25F',
      Cookie: stringifyCookie(cookie),
    },
  })
  const text = await response.text()
  const body = parseJsonObject(text)
  const cookies = readSetCookies(response.headers)
  const status = response.ok ? 200 : 502

  if (!response.ok) {
    logKugouLyricHttpDiagnostic('download-http-error', response.status, body, track)
  }
  checkKugouLyricsResponse('kugou-lyrics-' + format, response, body, cookie)

  return { status, body, cookies }
}

function checkKugouLyricsResponse(operation: string, response: Response, body: Record<string, unknown>, cookie: Record<string, string>) {
  checkKugouCredential(cookie, response, body)
  const details = kugouDetails(operation, body, response.status)
  if (!response.ok || (details.upstreamCode && details.upstreamCode !== 200)) throw kugouFailure(details)
  if (!Object.keys(body).length) throw new PlatformError(502, 'PLATFORM_INVALID_RESPONSE', '酷狗未返回有效的歌词数据。', details)
}

function buildLyricKeyword(track: Track) {
  if (track.artist && track.artist !== '未知歌手') {
    return `${track.artist} - ${track.title}`
  }

  return track.title
}

function extractLyricCandidate(body: Record<string, unknown>): KugouLyricCandidate | null {
  const candidates = [
    pickByPath(body, 'candidates.0'),
    pickByPath(body, 'data.candidates.0'),
    pickByPath(body, 'info.0'),
    pickByPath(body, 'list.0'),
    pickByPath(body, 'data.info.0'),
    pickByPath(body, 'data.list.0'),
    pickByPath(body, 'data.0'),
  ]

  for (const candidate of candidates) {
    if (!candidate || typeof candidate !== 'object') {
      continue
    }

    const id = pickString(candidate, ['id', 'lyrics_id', 'lyric_id', 'candidate_id'])
    const accesskey = pickString(candidate, ['accesskey', 'access_key', 'accessKey'])

    if (id && accesskey) {
      return { id, accesskey }
    }
  }

  return null
}

function extractLyricText(body: Record<string, unknown>) {
  const decodedContent = pickString(body, [
    'decodeContent',
    'data.decodeContent',
    'lrc',
    'data.lrc',
    'lyric',
    'lyrics',
    'data.lyric',
    'data.lyrics',
  ])

  if (decodedContent) {
    return decodedContent
  }

  const encodedContent = pickString(body, ['content', 'data.content'])

  if (!encodedContent) {
    return null
  }

  try {
    return Buffer.from(encodedContent, 'base64').toString('utf8')
  } catch {
    return null
  }
}

function extractKrcLyrics(body: Record<string, unknown>, track: Track): KugouLyricsResult | null {
  const encodedContent = pickString(body, ['content', 'data.content'])

  if (!encodedContent) {
    return null
  }

  try {
    const raw = decodeKrcContent(encodedContent)
    logKugouLyricTranslationProbe('krc-raw', track, body, raw)
    const lines = parseKrcText(raw)
    const translatedLines = mergeKrcLanguageTracks(lines, extractKrcLanguageTracks(raw, lines))

    if (translatedLines.length === 0) {
      logKugouKrcDiagnostic('parse-empty', track, raw)
      return null
    }

    return {
      kind: 'krc',
      raw,
      lines: translatedLines,
    }
  } catch (error) {
    console.warn(
      '[auralis:kugou-krc-decode-failed]')
    return null
  }
}

function decodeKrcContent(encodedContent: string) {
  const encryptedContent = Buffer.from(encodedContent, 'base64')

  if (encryptedContent.length <= 4 || encryptedContent.subarray(0, 4).toString('utf8') !== 'krc1') {
    throw new Error('invalid krc header')
  }

  const offsets = encryptedContent.subarray(0, 5).toString('utf8') === 'krc18' ? [5, 4] : [4, 5]
  let lastError: unknown = null

  for (const offset of offsets) {
    try {
      return decodeKrcContentWithOffset(encryptedContent, offset)
    } catch (error) {
      lastError = error
    }
  }

  throw lastError instanceof Error ? lastError : new Error('krc inflate failed')
}

function decodeKrcContentWithOffset(encryptedContent: Buffer, offset: number) {
  const compressedContent = Buffer.alloc(encryptedContent.length - offset)

  for (let index = offset; index < encryptedContent.length; index += 1) {
    compressedContent[index - offset] = encryptedContent[index] ^ KRC_XOR_KEY[(index - offset) % KRC_XOR_KEY.length]
  }

  return zlib.inflateSync(compressedContent).toString('utf8')
}

function parseKrcText(krcText: string) {
  return krcText
    .split(/\r?\n/)
    .flatMap((line) => parseKrcLine(line))
    .sort((a, b) => a.time - b.time)
}

function parseKrcLine(line: string) {
  const lineMatch = line.match(/^\[(\d+),(\d+)](.+)$/)

  if (!lineMatch) {
    return []
  }

  const lineStartMs = Number(lineMatch[1])
  const lineDurationMs = Number(lineMatch[2])
  const content = lineMatch[3] ?? ''
  const words = [...content.matchAll(/<(\d+),(\d+),\d+>([^<]*)/g)]
    .map((match) => {
      const wordOffsetMs = Number(match[1])
      const wordDurationMs = Number(match[2])
      const text = match[3] ?? ''

      return {
        text,
        start: (lineStartMs + wordOffsetMs) / 1000,
        end: (lineStartMs + wordOffsetMs + wordDurationMs) / 1000,
      }
    })
    .filter((word) => word.text.length > 0 && Number.isFinite(word.start) && Number.isFinite(word.end))
  const text = words.map((word) => word.text).join('').trim()

  if (!text || words.length === 0 || !Number.isFinite(lineStartMs) || !Number.isFinite(lineDurationMs)) {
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

interface KrcLanguageTracks {
  romanizations: string[]
  translations: string[]
}

function extractKrcLanguageTracks(krcText: string, sourceLines: TimedLyricLine[]): KrcLanguageTracks {
  const languageMatch = krcText.match(/\[language:([A-Za-z0-9+/=]+)]/)

  if (!languageMatch?.[1]) {
    return { romanizations: [], translations: [] }
  }

  try {
    const decodedText = Buffer.from(languageMatch[1], 'base64').toString('utf8')
    const parsed = JSON.parse(decodedText) as unknown
    const content = isRecord(parsed) && Array.isArray(parsed.content) ? parsed.content : []
    logKugouLyricLanguageBlocks(content)

    const sourceIsMostlyChinese = isMostlyChineseText(sourceLines.map((line) => line.text).join(''))
    const tracks: KrcLanguageTracks = { romanizations: [], translations: [] }

    content.forEach((entry) => {
      if (!isRecord(entry) || !Array.isArray(entry.lyricContent)) {
        return
      }

      const lines = entry.lyricContent
        .map((line) => (Array.isArray(line) ? line.filter((part): part is string => typeof part === 'string').join('') : ''))
        .map(cleanKrcTranslationText)

      if (lines.every((line) => !line)) {
        return
      }

      const blockKind = getKrcLanguageBlockKind(entry, lines, sourceIsMostlyChinese)

      if (blockKind === 'romanization') {
        tracks.romanizations = lines
      } else if (blockKind === 'translation') {
        tracks.translations = lines
      }
    })

    return tracks
  } catch (error) {
    console.warn(
      '[auralis:kugou-lyric-translation-parse-failed]')
    return { romanizations: [], translations: [] }
  }
}

function logKugouLyricLanguageBlocks(content: unknown[]) {
  console.info(
    '[auralis:kugou-lyric-language-blocks]')
}

function getKrcLanguageBlockKind(entry: Record<string, unknown>, lines: string[], sourceIsMostlyChinese: boolean): 'romanization' | 'translation' | null {
  const typeText = getKrcLanguageBlockTypeText(entry)
  const contentText = lines.join('')

  if (/roma|romaji|yomi|pronunciation|transliteration|kana|pinyin/.test(typeText)) {
    return 'romanization'
  }

  if (/trans|translate|translation|中文|翻译|譯/.test(typeText)) {
    return sourceIsMostlyChinese ? null : 'translation'
  }

  if (!sourceIsMostlyChinese && isMostlyChineseText(contentText)) {
    return 'translation'
  }

  if (isRomanizationLikeText(contentText)) {
    return 'romanization'
  }

  return null
}

function getKrcLanguageBlockTypeText(entry: Record<string, unknown>) {
  const lyricType = typeof entry.lyricType === 'number' ? entry.lyricType : typeof entry.lyricType === 'string' ? Number(entry.lyricType) : null
  const typeAlias = lyricType === 0 ? 'romanization' : lyricType === 1 ? 'translation' : ''

  return [
    typeAlias,
    entry.type,
    entry.language,
    entry.languageType,
    entry.lang,
    entry.name,
  ]
    .filter((value): value is string | number => typeof value === 'string' || typeof value === 'number')
    .join(' ')
    .toLowerCase()
}

function mergeKrcLanguageTracks(lines: TimedLyricLine[], tracks: KrcLanguageTracks): TimedLyricLine[] {
  if (lines.length === 0 || (tracks.translations.length === 0 && tracks.romanizations.length === 0)) {
    return lines
  }

  return lines.map((line, index) => ({
    ...line,
    ...(tracks.romanizations[index] ? { romanization: tracks.romanizations[index] } : {}),
    ...(tracks.translations[index] ? { translation: tracks.translations[index] } : {}),
  }))
}

function cleanKrcTranslationText(text: string) {
  const normalizedText = text.replace(/\s+/g, ' ').trim()

  if (!normalizedText || /歌词翻译|翻译由|贡献者|仅供参考/.test(normalizedText)) {
    return ''
  }

  return normalizedText
}

function isMostlyChineseText(text: string) {
  const meaningfulCharacters = [...text].filter((character) => /[\p{L}\p{N}]/u.test(character))

  if (meaningfulCharacters.length === 0) {
    return false
  }

  const chineseCharacters = meaningfulCharacters.filter((character) => /\p{Script=Han}/u.test(character))
  return chineseCharacters.length / meaningfulCharacters.length >= 0.45
}

function isRomanizationLikeText(text: string) {
  const normalizedText = text.replace(/\s+/g, ' ').trim()

  if (!normalizedText) {
    return false
  }

  const hasLatin = /[a-zA-Z]/.test(normalizedText)
  const hasHan = /\p{Script=Han}/u.test(normalizedText)

  return hasLatin && !hasHan && /^[a-zA-Z0-9\s'’.,!?;:()-]+$/.test(normalizedText)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function logKugouKrcDiagnostic(stage: string, track: Track, raw: string) {
  console.warn(
    '[auralis:kugou-krc-empty]')
}

function logKugouLyricFormatDiagnostic(stage: string, body: Record<string, unknown>, track: Track) {
  const decodedContent = pickString(body, [
    'decodeContent',
    'data.decodeContent',
    'lrc',
    'data.lrc',
    'lyric',
    'lyrics',
    'data.lyric',
    'data.lyrics',
  ])
  const encodedContent = pickString(body, ['content', 'data.content'])
  const decodedFromBase64 = encodedContent ? decodeLyricContentPreview(encodedContent) : null
  const contentPreview = decodedContent ?? decodedFromBase64
  logKugouLyricTranslationProbe(stage, track, body, contentPreview)

  console.info(
    '[auralis:kugou-lyric-format]')
}

function logKugouLyricTranslationProbe(stage: string, track: Track, body: Record<string, unknown>, content: string | null) {
  const bodyMatches = findTranslationLikeKeys(body)
  const contentMatches = findTranslationLikeContent(content)

  if (bodyMatches.length === 0 && contentMatches.length === 0) {
    return
  }

  console.info(
    '[auralis:kugou-lyric-translation-probe]')
}

function findTranslationLikeKeys(value: unknown, path = '', depth = 0): Array<{ path: string; type: string; preview?: string }> {
  if (depth > 5 || value === null || typeof value !== 'object') {
    return []
  }

  const matches: Array<{ path: string; type: string; preview?: string }> = []
  const entries = Array.isArray(value)
    ? value.map((item, index) => [String(index), item] as const)
    : Object.entries(value as Record<string, unknown>)

  for (const [key, child] of entries) {
    const nextPath = path ? `${path}.${key}` : key
    const normalizedKey = key.toLowerCase()

    if (/trans|translate|translation|language|roma|romaji|yomi|tlyric|rlyric/.test(normalizedKey)) {
      matches.push({
        path: nextPath,
        type: Array.isArray(child) ? 'array' : typeof child,
        preview: typeof child === 'string' ? sanitizeLyricPreview(child) ?? undefined : undefined,
      })
    }

    matches.push(...findTranslationLikeKeys(child, nextPath, depth + 1))

    if (matches.length >= 20) {
      return matches
    }
  }

  return matches
}

function findTranslationLikeContent(content: string | null) {
  if (!content) {
    return []
  }

  const patterns = [
    { label: 'translation-tag', pattern: /\[(?:language|translate|translation|trans|tlyric|rlyric)[^\]]*]/gi },
    { label: 'xml-translation-tag', pattern: /<(?:language|translate|translation|trans|tlyric|rlyric)\b[^>]*>/gi },
    { label: 'json-translation-key', pattern: /"(?:language|translate|translation|trans|tlyric|rlyric)"\s*:/gi },
    { label: 'krc-language-block', pattern: /\[language:[^\]]+]/gi },
  ]

  return patterns.flatMap(({ label, pattern }) =>
    [...content.matchAll(pattern)].slice(0, 5).map((match) => ({
      label,
      preview: sanitizeLyricPreview(match[0]),
    })),
  )
}

function decodeLyricContentPreview(encodedContent: string) {
  try {
    return Buffer.from(encodedContent, 'base64').toString('utf8')
  } catch {
    return null
  }
}

function detectLyricContentKind(content: string | null) {
  if (!content) {
    return 'empty'
  }

  if (content.includes('<') && content.includes('>')) {
    return 'xml-like'
  }

  if (/\[\d{1,2}:\d{2}(?:\.\d{1,3})?]/.test(content)) {
    return 'lrc-like'
  }

  if (/\[\d+,\d+]/.test(content) || /<\d+,\d+,\d+>/.test(content)) {
    return 'word-time-like'
  }

  return 'unknown-text'
}

function sanitizeLyricPreview(content: string | null) {
  if (!content) {
    return null
  }

  return content.replace(/\s+/g, ' ').slice(0, 160)
}

function logKugouLyricDiagnostic(stage: string, body: Record<string, unknown>, track: Track) {
  console.warn(
    '[auralis:kugou-lyric-empty]')
}

function logKugouLyricHttpDiagnostic(stage: string, httpStatus: number, body: Record<string, unknown>, track: Track) {
  console.warn(
    '[auralis:kugou-lyric-http]')
}

function logKugouRequestDiagnostic(
  options: {
    baseURL: string
    url: string
    method: 'GET' | 'POST'
  },
  httpStatus: number,
  body: Record<string, unknown>,
  headers: Record<string, string> = {},
) {
  console.warn(
    '[auralis:kugou-request-failed]')
}

function logKugouTopCardDiagnostic(
  cardId: number,
  pageSize: number,
  response: KugouResponse,
  musicItems: Array<Record<string, unknown>>,
  tracks: KugouSearchTrack[],
) {
  const data = pickObject(response.body, ['data'])
  const firstItem = musicItems[0]

  console.warn(
    '[auralis:kugou-top-card]')
}

function explicitPlayableUrls(body: Record<string, unknown>) {
  const urls = new Set<string>()
  for (const keys of [['url', 'play_url', 'playUrl', 'audio_url', 'purl'], ['backup_url', 'backupUrl']]) {
    for (const item of [body, pickByPath(body, 'data'), pickByPath(body, 'info')]) {
      for (const key of keys) {
        const value = pickByPath(item, key)
        for (const url of Array.isArray(value) ? value : [value]) {
          if (typeof url === 'string' && isLikelyAudioUrl(url)) urls.add(url)
        }
      }
    }
  }
  return [...urls]
}

function findPlayableUrlDeep(source: unknown): string | null {
  if (typeof source === 'string') {
    return isLikelyAudioUrl(source) ? source : null
  }

  if (Array.isArray(source)) {
    for (const item of source) {
      const url = findPlayableUrlDeep(item)

      if (url) {
        return url
      }
    }

    return null
  }

  if (!source || typeof source !== 'object') {
    return null
  }

  const object = source as Record<string, unknown>
  const preferredKeys = ['url', 'play_url', 'playUrl', 'audio_url', 'backup_url', 'backupUrl', 'purl']

  for (const key of preferredKeys) {
    const url = findPlayableUrlDeep(object[key])

    if (url) {
      return url
    }
  }

  for (const [key, value] of Object.entries(object)) {
    if (preferredKeys.includes(key) || shouldSkipDiagnosticKey(key)) {
      continue
    }

    const url = findPlayableUrlDeep(value)

    if (url) {
      return url
    }
  }

  return null
}

function isLikelyAudioUrl(value: string) {
  return /^https?:\/\//i.test(value) && !/\.(jpg|jpeg|png|webp|gif)(\?|$)/i.test(value)
}

function logKugouUrlDiagnostic(body: Record<string, unknown>, track: Track) {
  const diagnostic = {
    trackId: track.id,
    title: track.title,
    hash: track.kugouHash,
    rootKeys: Object.keys(body),
    status: pickNumber(body, ['status', 'error_code', 'err_code']),
    message: pickMessage(body),
    dataKeys: Object.keys(extractFirstObject(body)),
    sample: sanitizeForDiagnostic(body),
  }

  console.warn('[auralis:kugou-url-empty]')
}

function sanitizeForDiagnostic(source: unknown, depth = 0): unknown {
  if (depth > 2) {
    return '[depth-limit]'
  }

  if (Array.isArray(source)) {
    return source.slice(0, 2).map((item) => sanitizeForDiagnostic(item, depth + 1))
  }

  if (!source || typeof source !== 'object') {
    return source
  }

  return Object.fromEntries(
    Object.entries(source as Record<string, unknown>)
      .filter(([key]) => !shouldSkipDiagnosticKey(key))
      .slice(0, 30)
      .map(([key, value]) => [key, sanitizeForDiagnostic(value, depth + 1)]),
  )
}

function shouldSkipDiagnosticKey(key: string) {
  return /cookie|token|vip_token|authorization|password|secu/i.test(key)
}

function summarizeVipDetail(body: Record<string, unknown>) {
  const data = pickObject(body, ['data']) ?? body
  const busiVip = pickByPath(data, 'busi_vip')

  return {
    isVip: pickNumber(data, ['is_vip']),
    vipType: pickNumber(data, ['vip_type']),
    userType: pickNumber(data, ['user_type']),
    vipBeginTime: pickString(data, ['vip_begin_time']),
    vipEndTime: pickString(data, ['vip_end_time']),
    busiVip: Array.isArray(busiVip) ? busiVip.slice(0, 8).map((item) => sanitizeForDiagnostic(item, 1)) : [],
  }
}

function extractConceptVipState(body: Record<string, unknown>): ConceptVipState {
  const data = pickObject(body, ['data']) ?? body
  const busiVip = pickByPath(data, 'busi_vip')

  if (!Array.isArray(busiVip)) {
    return createEmptyConceptVipState()
  }

  for (const item of busiVip) {
    if (!item || typeof item !== 'object') {
      continue
    }

    const vip = item as Record<string, unknown>
    const busiType = pickString(vip, ['busi_type'])
    const isVip = pickNumber(vip, ['is_vip']) === 1
    const expireTime = pickString(vip, ['vip_end_time', 'paid_vip_expire_time', 'vip_clearday']) ?? ''
    const expireTimestamp = parseKugouDateTime(expireTime)
    const isNotExpired = expireTimestamp === null || expireTimestamp > Date.now()

    if (busiType === 'concept' && isVip && isNotExpired) {
      return {
        hasConceptVip: true,
        conceptVipType: 6,
        productType: pickString(vip, ['product_type']) ?? '',
        expireTime,
        isPaidVip: pickNumber(vip, ['is_paid_vip']) === 1,
      }
    }
  }

  return createEmptyConceptVipState()
}

function createEmptyConceptVipState(): ConceptVipState {
  return {
    hasConceptVip: false,
    conceptVipType: 0,
    productType: '',
    expireTime: '',
    isPaidVip: false,
  }
}

function parseKugouDateTime(value: string) {
  if (!value) {
    return null
  }

  const timestamp = Date.parse(`${value.replace(' ', 'T')}+08:00`)
  return Number.isFinite(timestamp) ? timestamp : null
}

function findFirstObjectWithAnyKey(source: unknown, keys: string[], depth = 0): Record<string, unknown> | null {
  if (!source || typeof source !== 'object' || depth > 5) {
    return null
  }

  if (!Array.isArray(source)) {
    const object = source as Record<string, unknown>

    if (keys.some((key) => key in object)) {
      return object
    }
  }

  const values = Array.isArray(source) ? source : Object.values(source as Record<string, unknown>)

  for (const value of values) {
    const matched = findFirstObjectWithAnyKey(value, keys, depth + 1)

    if (matched) {
      return matched
    }
  }

  return null
}

async function refreshKugouCookieText(cookieText: string) {
  const cookie = parseCookieText(cookieText)
  const refreshedCookie = await refreshKugouCookie(cookie)
  return stringifyCookie(refreshedCookie)
}

async function refreshKugouCookie(cookie: Record<string, string>) {
  if (!cookie.token || !cookie.userid) {
    return withDeviceCookie(cookie)
  }

  try {
    const deviceCookie = withDeviceCookie(cookie)
    const response = await kugouLoginByTokenRequest(deviceCookie)
    const dataBody = pickObject(response.body, ['data']) ?? {}
    const secuParams = pickString(dataBody, ['secu_params'])
    const tokenPayload = secuParams ? aesDecrypt(secuParams, response.tempKey) : {}
    const mergedData = { ...dataBody, ...tokenPayload }
    const nextCookie = {
      ...deviceCookie,
      token: pickString(mergedData, ['token']) ?? deviceCookie.token,
      userid: String(pickString(mergedData, ['userid']) ?? pickNumber(mergedData, ['userid']) ?? deviceCookie.userid),
      t1: pickString(mergedData, ['t1']) ?? deviceCookie.t1 ?? '',
      vip_type: pickString(mergedData, ['vip_type']) ?? deviceCookie.vip_type ?? '0',
      vip_token: pickString(mergedData, ['vip_token']) ?? deviceCookie.vip_token ?? '',
    }
    const conceptVip = await getKugouConceptVipState(nextCookie)
    const playableCookie = {
      ...nextCookie,
      concept_vip_type: conceptVip.hasConceptVip ? String(conceptVip.conceptVipType) : deviceCookie.concept_vip_type ?? '0',
      concept_vip_product: conceptVip.productType,
      concept_vip_expire_time: conceptVip.expireTime,
    }

    console.warn(
      '[auralis:kugou-token-refresh]')

    return playableCookie
  } catch (error) {
    console.warn(
      '[auralis:kugou-token-refresh]')
    return withDeviceCookie(cookie)
  }
}

async function kugouLoginByTokenRequest(cookie: Record<string, string>): Promise<KugouResponse & { tempKey: string }> {
  const dateNow = Date.now()
  const clienttime = Math.floor(dateNow / 1000)
  const encryptedToken = aesEncryptWithFixedKey({ clienttime, token: cookie.token }, TOKEN_REFRESH_AES_KEY, TOKEN_REFRESH_AES_IV)
  const encryptedParams = aesEncryptWithRandomKey({})
  const loginTrace = createLiteLoginTrace(dateNow, cookie.t1)
  const data = {
    dfid: cookie.dfid || '-',
    p3: encryptedToken,
    plat: 1,
    t1: loginTrace.t1,
    t2: loginTrace.t2,
    pk: rsaNoPaddingEncrypt({ clienttime_ms: dateNow, key: encryptedParams.key }),
    params: encryptedParams.value,
    userid: cookie.userid || '0',
    clienttime_ms: dateNow,
    dev: cookie.KUGOU_API_DEV ?? device.dev,
  }
  const response = await kugouRequest({
    baseURL: 'https://loginservice.kugou.com',
    url: '/v5/login_by_token',
    method: 'POST',
    data,
    cookie,
  })

  return { ...response, tempKey: encryptedParams.key }
}

async function kugouVipSongUrlRequest(track: Track, cookie: Record<string, string>, qualities?: readonly PlaybackQuality[]): Promise<KugouResponse> {
  const clienttime = Math.floor(Date.now() / 1000)
  const clienttimeMs = Date.now()
  const requestCookie = withDeviceCookie(cookie)
  const dfid = requestCookie.dfid
  const mid = requestCookie.KUGOU_API_MID
  const userid = requestCookie.userid ?? '0'
  const hash = track.kugouHash ?? ''
  const topLevelVipType = requestCookie.vip_type ?? 0
  const conceptVipType = Number(requestCookie.concept_vip_type ?? 0)
  const data = {
    area_code: '1',
    behavior: 'play',
    qualities: qualities ?? ['128', '320', 'flac', 'high', 'multitrack', 'viper_atmos', 'viper_tape', 'viper_clear', 'super'],
    resource: {
      album_audio_id: track.kugouMixSongId ?? 0,
      collect_list_id: '3',
      collect_time: clienttimeMs,
      hash,
      id: 0,
      page_id: 1,
      type: 'audio',
    },
    token: requestCookie.token ?? '',
    tracker_param: {
      all_m: 1,
      auth: '',
      is_free_part: 0,
      key: signVipKey(hash, mid, userid, APP_ID),
      module_id: 0,
      need_climax: 1,
      need_xcdn: 1,
      open_time: '',
      pid: '411',
      pidversion: '3001',
      priv_vip_type: '6',
      viptoken: requestCookie.vip_token ?? '',
    },
    userid: String(userid),
    vip: topLevelVipType,
  }
  const dataText = JSON.stringify(data)
  const params: Record<string, string | number> = {
    dfid,
    mid,
    uuid: '-',
    appid: APP_ID,
    clientver: CLIENT_VERSION,
    clienttime,
    ...(requestCookie.token ? { token: requestCookie.token } : {}),
    ...(requestCookie.userid ? { userid: requestCookie.userid } : {}),
  }
  params.signature = signatureAndroidParams(params, dataText)
  const requestUrl = new URL('/v6/priv_url', 'https://tracker.kugou.com')

  console.warn(
    '[auralis:kugou-vip-url-request]')

  Object.entries(params).forEach(([key, value]) => {
    requestUrl.searchParams.set(key, String(value))
  })

  const response = await platformFetch(requestUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': 'Android15-1070-11083-46-0-DiscoveryDRADProtocol-wifi',
      dfid,
      clienttime: String(clienttime),
      mid,
      'kg-rc': '1',
      'kg-thash': '5d816a0',
      'kg-rec': '1',
      'kg-rf': 'B9EDA08A64250DEFFBCADDEE00F8F25F',
      Cookie: stringifyCookie(requestCookie),
    },
    body: dataText,
  })
  const text = await response.text()
  const body = parseJsonObject(text)
  const cookies = readSetCookies(response.headers)
  checkKugouCredential(requestCookie, response, body)
  const details = kugouDetails('kugou-source', body, response.status)
  const errorCode = details.upstreamCode
  const status = response.ok && (!errorCode || errorCode === 0) ? 200 : 502
  const [explicitPlayableUrl] = explicitPlayableUrls(body)

  if (status !== 200 || !explicitPlayableUrl) {
    throw kugouSourceFailure(body, details, track, requestCookie)
  }

  console.warn(
    '[auralis:kugou-vip-url-result]')

  return { status, body, cookies, httpStatus: response.status }
}

function kugouSourceRestriction(body: Record<string, unknown>) {
  return explicitPlaybackRestriction('kugou', pickMessage(body) ?? pickString(body, ['error', 'data.error']))
}

function kugouSourceFailure(
  body: Record<string, unknown>,
  details: ReturnType<typeof kugouDetails>,
  track: Track,
  cookie: Record<string, string>,
) {
  if (details.upstreamCode === 20028 || details.upstreamCode === 34139) return kugouFailure(details)
  const restriction = kugouSourceRestriction(body)
  if (restriction) return new PlatformError(restriction.status, restriction.code, restriction.message, details)
  const message = pickMessage(body) ?? pickString(body, ['error', 'data.error']) ?? ''
  if (/^(?:File|Hash|M4a) not found$/i.test(message.trim())) {
    return new PlatformError(404, 'SOURCE_NOT_FOUND', '酷狗找不到这首歌的音频文件。', details)
  }
  if (details.upstreamState === 5 && /crash/i.test(message)) return new PlatformError(502, 'UPSTREAM_UNAVAILABLE', '酷狗音源服务报告内部故障，请稍后重试。', details)
  if (details.upstreamState === 5 && /bad behavior/i.test(message)) return new PlatformError(403, 'TRACK_ACCESS_RESTRICTED', '酷狗因安全规则拒绝了本次音源请求。', details)
  if (details.upstreamStatus === 200 && details.upstreamState === 2 && !details.upstreamCode) {
    const requirement = kugouPlaybackRequirement(extractFirstObject(body))
    const failure = sourceUnavailable('kugou', requirement === undefined ? track.playbackRequirement : requirement,
      getVipCookieState(cookie).isVip, track.playbackMembership)
    if (failure.status === 403) return new PlatformError(failure.status, failure.code, failure.message, details)
  }
  return kugouFailure(details)
}

async function kugouSongUrlRequest(track: Track, cookie: Record<string, string>, quality = 128): Promise<KugouResponse> {
  const clienttime = Math.floor(Date.now() / 1000)
  const requestCookie = withDeviceCookie(cookie)
  const dfid = requestCookie.dfid
  const mid = requestCookie.KUGOU_API_MID
  const userid = requestCookie.userid ?? '0'
  const hash = track.kugouHash?.toLowerCase() ?? ''
  const params: Record<string, string | number> = {
    dfid,
    mid,
    uuid: '-',
    appid: APP_ID,
    clientver: 11430,
    clienttime,
    token: requestCookie.token ?? '',
    userid,
    album_id: 0,
    area_code: 1,
    hash,
    ssa_flag: 'is_fromtrack',
    version: 11430,
    page_id: LITE_PLAY_PAGE_ID,
    quality,
    album_audio_id: Number(track.kugouMixSongId ?? 0),
    behavior: 'play',
    pid: LITE_PLAY_PID,
    cmd: 26,
    pidversion: 3001,
    IsFreePart: 0,
    ppage_id: LITE_PLAY_PPAGE_ID,
    cdnBackup: 1,
    module: '',
    key: signKey(hash, mid, userid, APP_ID),
  }
  params.signature = signatureAndroidParams(params, '')
  const requestUrl = new URL('/v5/url', 'https://gateway.kugou.com')

  Object.entries(params).forEach(([key, value]) => {
    requestUrl.searchParams.set(key, String(value))
  })

  const response = await platformFetch(requestUrl, {
    method: 'GET',
    headers: {
      'User-Agent': 'Android15-1070-11083-46-0-DiscoveryDRADProtocol-wifi',
      dfid,
      clienttime: String(clienttime),
      mid,
      'kg-rc': '1',
      'kg-thash': '5d816a0',
      'kg-rec': '1',
      'kg-rf': 'B9EDA08A64250DEFFBCADDEE00F8F25F',
      'x-router': 'trackercdn.kugou.com',
      Cookie: stringifyCookie(requestCookie),
    },
  })
  const text = await response.text()
  const body = parseJsonObject(text)
  const cookies = readSetCookies(response.headers)
  checkKugouCredential(requestCookie, response, body)
  const details = kugouDetails('kugou-source', body, response.status)
  const errorCode = details.upstreamCode
  const status = response.ok && (!errorCode || errorCode === 0) ? 200 : 502

  if (status !== 200 || [0, 2, 3, 5].includes(details.upstreamState ?? -1)) {
    throw kugouSourceFailure(body, details, track, requestCookie)
  }

  return { status, body, cookies, httpStatus: response.status }
}

function kugouDetails(operation: string, body: Record<string, unknown>, upstreamStatus?: number) {
  const codes = ['error_code', 'err_code', 'errcode', 'data.error_code', 'data.errcode']
  const upstreamCode = codes.map((field) => pickNumber(body, [field])).find((code) => code !== null && code !== 0) ?? undefined
  return { operation, provider: 'kugou' as const, upstreamStatus, upstreamCode, upstreamState: pickNumber(body, ['status']) ?? undefined }
}

async function kugouRequest(options: {
  baseURL: string
  url: string
  method: 'GET' | 'POST'
  data?: Record<string, unknown>
  params?: Record<string, unknown>
  cookie?: Record<string, string>
  headers?: Record<string, string>
  preserveCookie?: boolean
  allowStatusError?: boolean
}): Promise<KugouResponse> {
  const cookie = options.preserveCookie ? options.cookie ?? {} : withDeviceCookie(options.cookie)
  const clienttime = Math.floor(Date.now() / 1000)
  const params = {
    dfid: cookie.dfid,
    mid: cookie.KUGOU_API_MID ?? cookie.mid ?? device.mid,
    uuid: '-',
    appid: APP_ID,
    clientver: CLIENT_VERSION,
    clienttime,
    ...(cookie.token ? { token: cookie.token } : {}),
    ...(cookie.userid ? { userid: cookie.userid } : {}),
    ...(options.params ?? {}),
  }
  const dataText = options.data ? JSON.stringify(options.data) : ''
  const signature = signatureAndroidParams(params, dataText)
  const requestUrl = new URL(options.url, options.baseURL)

  Object.entries({ ...params, signature }).forEach(([key, value]) => {
    requestUrl.searchParams.set(key, String(value))
  })

  const response = await platformFetch(requestUrl, {
    method: options.method,
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': 'Android15-1070-11083-46-0-DiscoveryDRADProtocol-wifi',
      dfid: params.dfid,
      clienttime: String(params.clienttime),
      mid: String(params.mid),
      'kg-rc': '1',
      'kg-thash': '5d816a0',
      'kg-rec': '1',
      'kg-rf': 'B9EDA08A64250DEFFBCADDEE00F8F25F',
      Cookie: stringifyCookie(cookie),
      ...(options.headers ?? {}),
    },
    body: options.data ? dataText : undefined,
  })

  const text = await response.text()
  const body = parseJsonObject(text)
  const cookies = readSetCookies(response.headers)
  const headers = readKugouHeaders(response.headers)
  const details = kugouDetails(options.url, body, response.status)
  const errorCode = details.upstreamCode
  const status = response.ok && (!errorCode || errorCode === 0) ? 200 : 502
  checkKugouCredential(cookie, response, body)

  if (status !== 200) {
    logKugouRequestDiagnostic(options, response.status, body, headers)
    if (options.allowStatusError) {
      return { status, body, cookies, headers, httpStatus: response.status }
    }
    throw kugouFailure(details)
  }

  return { status, body, cookies, headers, httpStatus: response.status }
}

function checkKugouCredential(cookie: Record<string, string>, response: Response, body: Record<string, unknown>) {
  const message = pickMessage(body)?.trim() ?? ''
  const tokenRejected = /^(?:(?:用户)?token(?:已)?(?:过期|失效|无效)|(?:登录状态|登录态)(?:已)?(?:失效|过期)|invalid token|token expired)[。.!！]?$/i.test(message)
  const details = kugouDetails('kugou-credential', body, response.status)
  if (cookie.token && (response.status === 401 || tokenRejected || details.upstreamCode === 20017 || details.upstreamCode === 20018)) {
    const failure = rejectedPlatformCredential()
    throw new PlatformError(failure.status, failure.code, '酷狗登录已失效，请重新授权酷狗账号。', details)
  }
}

function extractSearchItems(body: Record<string, unknown>) {
  const candidates = [
    pickByPath(body, 'data.info'),
    pickByPath(body, 'data.lists'),
    pickByPath(body, 'data.list'),
    pickByPath(body, 'data.songs'),
    pickByPath(body, 'data'),
    pickByPath(body, 'info'),
  ]

  for (const candidate of candidates) {
    if (Array.isArray(candidate)) {
      return candidate.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
    }
  }

  return null
}

function extractMusicItems(body: Record<string, unknown>, strict = false) {
  const candidates = [
    pickByPath(body, 'data.info'),
    pickByPath(body, 'data.list'),
    pickByPath(body, 'data.lists'),
    pickByPath(body, 'data.songs'),
    pickByPath(body, 'data.songlist'),
    pickByPath(body, 'data.songList'),
    pickByPath(body, 'data.song_list'),
    pickByPath(body, 'data.songs.list'),
    pickByPath(body, 'data.list.info'),
    pickByPath(body, 'data.info.list'),
    pickByPath(body, 'data.files'),
    pickByPath(body, 'data.file_list'),
    pickByPath(body, 'data.audio_info'),
    pickByPath(body, 'data.audios'),
    pickByPath(body, 'data.resources'),
    pickByPath(body, 'data.recommend'),
    pickByPath(body, 'data.recommend.list'),
    pickByPath(body, 'data.card.list'),
    pickByPath(body, 'data.list.0.resources'),
    pickByPath(body, 'data'),
    pickByPath(body, 'songs'),
    pickByPath(body, 'list'),
    pickByPath(body, 'info'),
  ]

  for (const candidate of candidates) {
    if (Array.isArray(candidate)) {
      if (strict && candidate.some((item) => !item || typeof item !== 'object' || Array.isArray(item))) {
        throw incompleteKugouList()
      }
      return candidate.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
    }
  }

  if (strict) throw incompleteKugouList()
  return findFirstObjectArray(body, (item) => Boolean(pickString(item, ['hash', 'Hash', 'FileHash', 'file_hash', 'audio_hash'])))
}

function extractRankItems(body: Record<string, unknown>) {
  const candidates = [
    pickByPath(body, 'data.info'),
    pickByPath(body, 'data.list'),
    pickByPath(body, 'data.lists'),
    pickByPath(body, 'data.ranklist'),
    pickByPath(body, 'data.rank_list'),
    pickByPath(body, 'data'),
    pickByPath(body, 'ranklist'),
    pickByPath(body, 'list'),
  ]

  for (const candidate of candidates) {
    if (Array.isArray(candidate)) {
      return candidate.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
    }
  }

  return findFirstObjectArray(body, (item) => Boolean(pickString(item, ['rankid', 'rank_id', 'id', 'rankId'])))
}

function extractPlaylistItems(body: Record<string, unknown>) {
  if (pickNumber(body, ['status']) === 0) throw incompleteKugouList()
  const candidates = [
    pickByPath(body, 'data.info'),
    pickByPath(body, 'data.list'),
    pickByPath(body, 'data.lists'),
    pickByPath(body, 'data.playlist'),
    pickByPath(body, 'data.playlists'),
    pickByPath(body, 'data'),
    pickByPath(body, 'info'),
    pickByPath(body, 'list'),
    pickByPath(body, 'lists'),
  ]

  for (const candidate of candidates) {
    if (Array.isArray(candidate)) {
      if (candidate.some((item) => !item || typeof item !== 'object' || Array.isArray(item))) {
        throw incompleteKugouList()
      }
      return candidate.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
    }
  }

  throw incompleteKugouList()
}

function findFirstObjectArray(source: unknown, predicate: (item: Record<string, unknown>) => boolean): Record<string, unknown>[] {
  if (Array.isArray(source)) {
    const objectItems = source.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')

    if (objectItems.some(predicate)) {
      return objectItems
    }

    for (const item of objectItems) {
      const nestedItems = findFirstObjectArray(item, predicate)

      if (nestedItems.length > 0) {
        return nestedItems
      }
    }

    return []
  }

  if (!source || typeof source !== 'object') {
    return []
  }

  for (const value of Object.values(source)) {
    const nestedItems = findFirstObjectArray(value, predicate)

    if (nestedItems.length > 0) {
      return nestedItems
    }
  }

  return []
}

function extractFirstObject(body: Record<string, unknown>) {
  const candidates = [
    pickByPath(body, 'data.0'),
    pickByPath(body, 'data.info.0'),
    pickByPath(body, 'data.list.0'),
    pickByPath(body, 'data'),
    pickByPath(body, 'info.0'),
    body,
  ]

  for (const candidate of candidates) {
    if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
      return candidate as Record<string, unknown>
    }
  }

  return {}
}

function normalizeRankCard(item: Record<string, unknown>): KugouRankCard | null {
  const rankId = pickString(item, ['rankid', 'rank_id', 'id', 'rankId'])

  if (!rankId) {
    return null
  }

  const title = pickString(item, ['rankname', 'rank_name', 'name', 'title']) ?? `排行榜 ${rankId}`
  const rankCid = pickString(item, ['rank_cid', 'rankcid', 'cid', 'rankCid'])
  const coverUrl = normalizeCoverUrl(pickString(item, ['imgurl', 'image', 'cover', 'pic', 'sizable_cover', 'album_img']))

  return {
    id: `rank:${rankId}:${rankCid ?? 'current'}`,
    title,
    description: pickString(item, ['intro', 'description', 'desc', 'update_frequency']) ?? '酷狗排行榜',
    coverUrl,
    rankId,
    rankCid,
  }
}

function normalizeRemotePlaylist(item: Record<string, unknown>, fallbackOwnerUserId: string): RemoteList | null {
  const listId = pickString(item, ['listid', 'list_id', 'id', 'specialid', 'special_id'])

  if (!listId) {
    return null
  }

  const title = pickString(item, ['name', 'listname', 'list_name', 'title', 'specialname', 'playlist_name']) ?? `酷狗歌单 ${listId}`
  const owner = pickString(item, ['userid', 'user_id', 'owner_user_id', 'owner.userid'])
  return {
    provider: 'kugou',
    providerPlaylistId: listId,
    providerOwnerUserId: owner ?? fallbackOwnerUserId,
    title,
    description: pickString(item, ['intro', 'description', 'desc']) ?? '',
    coverUrl: normalizeCoverUrl(pickString(item, ['pic', 'image', 'imgurl', 'cover', 'sizable_cover', 'list_pic'])),
    trackCount: pickNumber(item, ['count', 'total', 'song_count', 'songcount', 'music_count']) ?? 0,
    globalCollectionId: pickString(item, ['global_collection_id', 'globalCollectionId', 'gid']),
    isFavorite: (!owner || owner === fallbackOwnerUserId) && /^我喜欢(的音乐)?$/.test(title.replace(/\s/g, '')),
  }
}

function normalizeRemotePlaylistTrack(item: Record<string, unknown>): KugouRemotePlaylistTrack | null {
  const track = normalizeSearchTrack(item)

  if (!track) {
    return null
  }

  return {
    ...track,
    kugouFileId: pickString(item, ['fileid', 'file_id', 'FileID', 'id', 'audio_info.fileid', 'audio_info.file_id']),
  }
}

function kugouPlaybackRequirement(item: unknown) {
  for (const source of [item, pickByPath(item, 'audio_info'), pickByPath(item, 'privilege')]) {
    const payType = pickNumber(source, ['PayType', 'pay_type'])
    const albumPrivilege = pickNumber(source, ['AlbumPrivilege', 'album_privilege', 'privilege'])
    if (payType === 3 && albumPrivilege === 10) return 'vip' as const
    if (payType === 0 && albumPrivilege === 0) return null
  }
  const restriction = explicitPlaybackRestriction('kugou', isRecord(item) ? pickMessage(item) : undefined)
  if (restriction?.code === 'TRACK_VIP_REQUIRED') return 'vip' as const
  if (restriction?.code === 'TRACK_PURCHASE_REQUIRED') return 'purchase' as const
}

function normalizeSearchTrack(item: Record<string, unknown>): KugouSearchTrack | null {
  const fileNameInfo = normalizeFileName(pickString(item, ['filename', 'FileName', 'audio_name', 'ori_audio_name', 'audio_info.audio_name']))
  const hash = pickString(item, [
    'hash',
    'Hash',
    'FileHash',
    'file_hash',
    'audio_hash',
    'SQFileHash',
    'HQFileHash',
    'audio_info.hash',
    'audio_info.Hash',
    'audio_info.FileHash',
    'audio_info.file_hash',
    'audio_info.audio_hash',
    'audio_info.SQFileHash',
    'audio_info.HQFileHash',
  ])
  const rawTitle = pickString(item, [
    'songname',
    'SongName',
    'name',
    'audio_name',
    'song_name',
    'ori_audio_name',
    'audio_info.songname',
    'audio_info.song_name',
    'audio_info.audio_name',
    'audio_info.name',
  ])
  const titleInfo = normalizeFileName(rawTitle)
  const title = fileNameInfo?.title ?? titleInfo?.title ?? rawTitle
  const artist =
    pickString(item, ['singername', 'SingerName', 'author_name', 'singer_name', 'audio_info.author_name', 'audio_info.singername', 'audio_info.singer_name']) ??
    pickAuthorName(item) ??
    fileNameInfo?.artist ??
    titleInfo?.artist

  if (!hash || !title) {
    return null
  }

  return {
    id: `kugou:${hash}`,
    title,
    artist: artist ?? '未知歌手',
    album: pickString(item, ['album_name', 'AlbumName', 'albumname', 'album_info.album_name', 'album_info.albumname', 'audio_info.album_name']) ?? '未知专辑',
    duration: normalizeDurationSeconds(pickNumber(item, ['duration', 'Duration', 'timelen', 'time_length', 'audio_info.duration', 'audio_info.timelen', 'audio_info.time_length']) ?? 0),
    coverUrl: pickCoverUrl(item),
    playbackRequirement: kugouPlaybackRequirement(item) ?? undefined,
    playbackMembership: membershipFromPlaybackMessage('kugou', pickMessage(item)),
    kugouHash: hash,
    kugouMixSongId: pickString(item, [
      'mixsongid',
      'MixSongID',
      'album_audio_id',
      'AlbumAudioID',
      'audio_id',
      'audio_info.mixsongid',
      'audio_info.MixSongID',
      'audio_info.album_audio_id',
      'audio_info.AlbumAudioID',
      'audio_info.audio_id',
    ]),
  }
}

function normalizeDurationSeconds(value: number) {
  if (!Number.isFinite(value) || value <= 0) {
    return 0
  }

  return value > 3600 ? Math.round(value / 1000) : value
}

function pickAuthorName(item: Record<string, unknown>) {
  const authors = pickByPath(item, 'authors')

  if (typeof authors === 'string' && authors.trim()) {
    return authors.trim()
  }

  if (!Array.isArray(authors)) {
    return null
  }

  const names = authors
    .map((author) => {
      if (typeof author === 'string') {
        return author
      }

      if (author && typeof author === 'object') {
        return pickString(author, ['author_name', 'singername', 'name'])
      }

      return null
    })
    .filter((name): name is string => Boolean(name))

  return names.length > 0 ? names.join(' / ') : null
}

function normalizeFileName(fileName: string | null) {
  if (!fileName) {
    return null
  }

  const [artist, ...titleParts] = fileName.split(' - ')
  const title = titleParts.join(' - ').trim()

  return {
    artist: title ? artist?.trim() || null : null,
    title: title || fileName,
  }
}

function pickCoverUrl(item: unknown) {
  return normalizeCoverUrl(
    pickString(item, [
      'image',
      'Image',
      'img',
      'cover',
      'cover_pic',
      'coverPic',
      'pic',
      'album_img',
      'albumImg',
      'sizable_cover',
      'sizableCover',
      'audio_info.image',
      'audio_info.img',
      'audio_info.cover',
      'audio_info.cover_pic',
      'audio_info.album_img',
      'audio_info.sizable_cover',
      'album_info.cover',
      'album_info.cover_pic',
      'album_info.album_img',
      'album_info.sizable_cover',
      'trans_param.union_cover',
      'trans_param.unionCover',
    ]),
  )
}

function normalizeCoverUrl(coverUrl: string | null) {
  if (!coverUrl) {
    return null
  }

  return coverUrl.replace('{size}', '400')
}

function aesEncryptWithRandomKey(data: unknown) {
  const tempKey = randomString(16).toLowerCase()
  const key = md5(tempKey).slice(0, 32)
  const iv = key.slice(-16)
  const cipher = crypto.createCipheriv('aes-256-cbc', Buffer.from(key), Buffer.from(iv))
  const value = Buffer.concat([cipher.update(serializeAesPayload(data), 'utf8'), cipher.final()]).toString('hex')

  return { key: tempKey, value }
}

function aesEncryptWithFixedKey(data: unknown, key: string, iv: string) {
  const cipher = crypto.createCipheriv('aes-256-cbc', Buffer.from(key), Buffer.from(iv))
  return Buffer.concat([cipher.update(serializeAesPayload(data), 'utf8'), cipher.final()]).toString('hex')
}

function serializeAesPayload(data: unknown) {
  return typeof data === 'string' ? data : JSON.stringify(data)
}

function aesDecrypt(hexText: string, tempKey: string): Record<string, string> {
  const key = md5(tempKey).slice(0, 32)
  const iv = key.slice(-16)
  const decipher = crypto.createDecipheriv('aes-256-cbc', Buffer.from(key), Buffer.from(iv))
  const text = Buffer.concat([decipher.update(Buffer.from(hexText, 'hex')), decipher.final()]).toString('utf8')

  try {
    const parsed = JSON.parse(text) as unknown
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {}
  } catch {
    return { token: text }
  }
}

function rsaNoPaddingEncrypt(data: Record<string, unknown>) {
  const source = Buffer.from(JSON.stringify(data))
  const padded = Buffer.alloc(128)
  source.copy(padded)
  return crypto.publicEncrypt({ key: PUBLIC_RSA_KEY, padding: crypto.constants.RSA_NO_PADDING }, padded).toString('hex')
}

async function generateSidEdt(options: { mid: string; userid: string | number; dfid: string; webgl: string }) {
  const key = md5(randomString(16)).slice(0, 16)
  const plaintext = [
    `mid=${options.mid || 0}`,
    `userid=${options.userid || 0}`,
    `dfid=${options.dfid || 0}`,
    `webgl=${options.webgl || randomUInt64String()}`,
    'webdriver=0',
    `ts=${Date.now()}`,
    `data=${generateEdtData()}`,
  ].join(';')

  const aesKey = await crypto.webcrypto.subtle.importKey(
    'raw',
    textToBytes(key),
    { name: 'AES-CBC' },
    false,
    ['encrypt'],
  )
  const edtBuffer = await crypto.webcrypto.subtle.encrypt(
    {
      name: 'AES-CBC',
      iv: textToBytes(VERIFY_SIMULATE_AES_IV),
    },
    aesKey,
    textToBytes(plaintext),
  )

  const rsaKey = await crypto.webcrypto.subtle.importKey(
    'spki',
    pemToArrayBuffer(VERIFY_SIMULATE_RSA_KEY),
    {
      name: 'RSA-OAEP',
      hash: 'SHA-256',
    },
    false,
    ['encrypt'],
  )
  const sidBuffer = await crypto.webcrypto.subtle.encrypt({ name: 'RSA-OAEP' }, rsaKey, textToBytes(key))

  return {
    edt: Buffer.from(edtBuffer).toString('base64'),
    sid: Buffer.from(sidBuffer).toString('base64'),
  }
}

function generateEdtData() {
  const sentinel = 0xffffffff - randomInt(0, 19)
  const points = randomInt(30, 60)
  const startX = randomInt(200, 600)
  const startY = randomInt(200, 500)
  const endX = randomInt(500, 700)
  const endY = randomInt(80, 150)
  const entries: string[] = []
  let timestamp = 0
  let eventIndex = 0

  const pushScroll = (time: number, index: number) => {
    entries.push(`5,${time},${index}`)
    entries.push(`5,${sentinel},${index}`)
  }
  const pushWindow = (time: number, index: number, width: number, height: number) => {
    entries.push(`6,${time},${index},${width},${height}`)
    entries.push(`6,${sentinel},${index},${width},${height}`)
  }
  const pushMove = (time: number, index: number, x: number, y: number) => {
    entries.push(`3,${time},${index},${x},${y}`)
    entries.push(`3,${sentinel},${index},${x},${y}`)
  }

  pushScroll(0, 0)
  pushScroll(0, 0)
  timestamp += randomInt(5, 20)
  pushWindow(timestamp, eventIndex, 750, 500)
  eventIndex += 1

  for (let index = 0; index < 3; index += 1) {
    timestamp += randomInt(80, 600)
    pushScroll(timestamp, eventIndex)
    eventIndex += 1
  }

  let subIndex = 0
  const path = createBezierPath(startX, startY, endX, endY, points)
  path.forEach(({ x, y }, index) => {
    timestamp += randomInt(8, 50)
    pushMove(timestamp, subIndex, Math.round(x), Math.round(y))

    if (index > 0 && index % 12 === 0) {
      timestamp += randomInt(20, 60)
      pushScroll(timestamp, eventIndex)
      eventIndex += 1
    }

    subIndex = (subIndex + 1) % 2
  })

  timestamp += randomInt(5, 30)
  pushMove(timestamp, 1, Math.round(endX + randomInt(-5, 5)), Math.round(endY + randomInt(-5, 5)))

  return entries.join(':')
}

function createBezierPath(startX: number, startY: number, endX: number, endY: number, pointCount: number) {
  const control1X = startX + (endX - startX) * 0.3 + randomInt(-80, 80)
  const control1Y = startY + (endY - startY) * 0.2 + randomInt(-60, 60)
  const control2X = startX + (endX - startX) * 0.7 + randomInt(-60, 60)
  const control2Y = startY + (endY - startY) * 0.8 + randomInt(-40, 40)

  return Array.from({ length: pointCount + 1 }, (_, index) => {
    const time = index / pointCount
    const reverse = 1 - time
    const jitter = Math.max(0.5, 3 - time * 2.5)

    return {
      x:
        reverse ** 3 * startX +
        3 * reverse ** 2 * time * control1X +
        3 * reverse * time ** 2 * control2X +
        time ** 3 * endX +
        (Math.random() - 0.5) * jitter,
      y:
        reverse ** 3 * startY +
        3 * reverse ** 2 * time * control1Y +
        3 * reverse * time ** 2 * control2Y +
        time ** 3 * endY +
        (Math.random() - 0.5) * jitter,
    }
  })
}

function pemToArrayBuffer(pem: string) {
  const base64 = pem.replace(/-----BEGIN PUBLIC KEY-----|-----END PUBLIC KEY-----|\s/g, '')
  return Buffer.from(base64, 'base64')
}

function textToBytes(value: string) {
  return new TextEncoder().encode(value)
}

function randomInt(min: number, max: number) {
  return Math.floor(Math.random() * (max - min + 1)) + min
}

function signatureAndroidParams(params: Record<string, unknown>, dataText = '') {
  const paramsString = Object.keys(params)
    .sort()
    .map((key) => `${key}=${stringifyParam(params[key])}`)
    .join('')

  return md5(`${ANDROID_SIGN_SALT}${paramsString}${dataText}${ANDROID_SIGN_SALT}`)
}

function signParamsKey(data: number) {
  return md5(`${APP_ID}${PARAM_KEY_SALT}${CLIENT_VERSION}${data}`)
}

function signKey(hash: string, mid: string, userid: string | number, appid: string | number) {
  return md5(`${hash}185672dd44712f60bb1736df5a377e82${appid}${mid}${userid || 0}`)
}

function signVipKey(hash: string, mid: string, userid: string | number, appid: string | number) {
  return md5(`${hash}185672dd44712f60bb1736df5a377e82${appid}${mid}${userid || 0}`)
}

function getVipCookieState(cookie: Record<string, string>) {
  const vipType = Number(cookie.vip_type ?? 0)
  const normalizedVipType = Number.isFinite(vipType) ? vipType : 0
  const conceptVipType = Number(cookie.concept_vip_type ?? 0)
  const normalizedConceptVipType = Number.isFinite(conceptVipType) ? conceptVipType : 0
  const hasVipToken = Boolean(cookie.vip_token)
  const hasConceptVip = normalizedConceptVipType > 0

  return {
    vipType: normalizedVipType,
    conceptVipType: normalizedConceptVipType,
    hasVipToken,
    hasConceptVip,
    isVip: hasVipToken || normalizedVipType > 0 || hasConceptVip,
  }
}

function stringifyParam(value: unknown) {
  return value && typeof value === 'object' ? JSON.stringify(value) : String(value)
}

function createLiteLoginTrace(timestamp: number, t1?: string) {
  return {
    t1: aesEncryptWithFixedKey(t1 ? `${t1}|${timestamp}` : `|${timestamp}`, LITE_T1_AES_KEY, LITE_T1_AES_IV),
    t2: aesEncryptWithFixedKey(
      `${device.guid}|0f607264fc6318a92b9e13c65db7cd3c|${device.mac}|${device.dev}|${timestamp}`,
      LITE_T2_AES_KEY,
      LITE_T2_AES_IV,
    ),
  }
}

function withDeviceCookie(cookie: Record<string, string> = {}): Record<string, string> {
  return {
    ...cookie,
    dfid: cookie.dfid || device.dfid,
    KUGOU_API_PLATFORM: cookie.KUGOU_API_PLATFORM || device.platform,
    KUGOU_API_GUID: cookie.KUGOU_API_GUID || device.guid,
    KUGOU_API_MID: cookie.KUGOU_API_MID || cookie.mid || device.mid,
    KUGOU_API_DEV: (cookie.KUGOU_API_DEV || device.dev).toUpperCase(),
    KUGOU_API_MAC: (cookie.KUGOU_API_MAC || device.mac).toUpperCase(),
    KUGOU_API_WEBGL: cookie.KUGOU_API_WEBGL || device.webgl,
  }
}

function buildCookie(cookies: string[], values: Record<string, string | null | undefined>) {
  const normalized = cookies
    .map((cookie) => cookie.split(';')[0]?.trim())
    .filter((cookie): cookie is string => Boolean(cookie))

  Object.entries(values).forEach(([key, value]) => {
    if (value === null || value === undefined) {
      return
    }

    const pair = `${key}=${value}`

    if (!normalized.some((cookie) => cookie.startsWith(`${key}=`))) {
      normalized.push(pair)
    }
  })

  return normalized.join(';')
}

function parseCookieText(cookieText: string): Record<string, string> {
  return cookieText
    .split(';')
    .map((pair) => pair.trim())
    .filter(Boolean)
    .reduce<Record<string, string>>((cookieMap, pair) => {
      const separatorIndex = pair.indexOf('=')

      if (separatorIndex <= 0) {
        return cookieMap
      }

      cookieMap[pair.slice(0, separatorIndex).trim()] = pair.slice(separatorIndex + 1).trim()
      return cookieMap
    }, {})
}

function stringifyCookie(cookie: Record<string, string>) {
  return Object.entries(cookie)
    .filter(([, value]) => Boolean(value))
    .map(([key, value]) => `${key}=${value}`)
    .join('; ')
}

function readSetCookies(headers: Headers) {
  const getSetCookie = (headers as Headers & { getSetCookie?: () => string[] }).getSetCookie

  if (getSetCookie) {
    return getSetCookie.call(headers)
  }

  const cookie = headers.get('set-cookie')
  return cookie ? [cookie] : []
}

function readKugouHeaders(headers: Headers): Record<string, string> {
  return {
    ssaCode: headers.get('ssa-code') ?? headers.get('SSA-CODE') ?? '',
  }
}

function parseJsonObject(text: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(text) as unknown
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

async function getKugouConceptVipState(cookie: Record<string, string>): Promise<ConceptVipState> {
  try {
    const response = await kugouRequest({
      baseURL: 'https://kugouvip.kugou.com',
      url: '/v1/get_union_vip',
      method: 'GET',
      params: {
        busi_type: 'concept',
      },
      cookie,
    })
    const summary = summarizeVipDetail(response.body)
    const conceptVip = extractConceptVipState(response.body)

    console.warn(
      '[auralis:kugou-vip-detail]')

    return conceptVip
  } catch (error) {
    console.warn(
      '[auralis:kugou-vip-detail]')

    return createEmptyConceptVipState()
  }
}

export async function getKugouMembership(credential: string): Promise<MusicMembership> {
  const cookie = parseCookieText(credential)
  const response = await kugouRequest({
    baseURL: 'https://vip.kugou.com',
    url: '/user/vipinfo',
    method: 'GET',
    params: { clienttoken: cookie.token, clientappid: APP_ID, kugouid: cookie.userid, infotype: 1 },
    cookie,
  })
  const data = pickObject(response.body, ['data'])
  if (!data || Number(response.body.status) !== 1) {
    throw new PlatformError(502, 'PLATFORM_INVALID_RESPONSE', '酷狗未返回可确认的会员信息。', kugouDetails('kugou-membership', response.body, response.httpStatus))
  }
  const music = pickNumber(data, ['m_type'])
  const vip = pickNumber(data, ['vip_type'])
  const type = pickNumber(data, ['user_type'])
  if (type !== null && (type & 16) === 16) return { tier: 'kugou-svip' }
  if (vip === 6 || (vip !== null && vip > 0 && vip < 5 && music !== null && music > 0)) return { tier: 'kugou-vip' }
  if (vip === 0 && music !== null && music > 0 && music <= 4) return { tier: 'kugou-music' }
  if (vip === 0 && music === 0) return { tier: 'none' }
  return { tier: vip || music ? 'other' : 'unknown' }
}

function createDevice(): KugouDevice {
  const guid = md5(crypto.randomUUID())

  return {
    dfid: randomString(24),
    guid,
    mid: BigInt(`0x${md5(guid)}`).toString(),
    dev: randomString(10).toUpperCase(),
    mac: '02:00:00:00:00:00',
    webgl: randomUInt64String(),
    platform: KUGOU_PLATFORM,
  }
}

function randomUInt64String() {
  return BigInt(`0x${crypto.randomBytes(8).toString('hex')}`).toString()
}

function randomString(length: number) {
  const chars = '1234567890ABCDEFGHIJKLMNOPQRSTUVWXYZ'
  return Array.from({ length }, () => chars[Math.floor(Math.random() * chars.length)]).join('')
}

function md5(value: string | number) {
  return crypto.createHash('md5').update(String(value)).digest('hex')
}

function assertMobile(mobile: string) {
  if (!/^1\d{10}$/.test(mobile.trim())) {
    throw new Error('请输入正确的 11 位手机号')
  }
}

function pickMessage(source: Record<string, unknown>) {
  return pickString(source, ['message', 'msg', 'errmsg', 'error_msg', 'data.message', 'data.msg', 'data.errmsg'])
}

function pickObject(source: unknown, paths: string[]) {
  for (const path of paths) {
    const value = pickByPath(source, path)

    if (value && typeof value === 'object') {
      return value as Record<string, unknown>
    }
  }

  return null
}

function pickString(source: unknown, paths: string[]) {
  for (const path of paths) {
    const value = pickByPath(source, path)

    if (typeof value === 'string' && value.trim()) {
      return value.trim()
    }

    if (typeof value === 'number') {
      return String(value)
    }
  }

  return null
}

function pickStringArray(source: unknown, paths: string[]) {
  for (const path of paths) {
    const value = pickByPath(source, path)

    if (Array.isArray(value)) {
      return value.map((item) => String(item)).slice(0, 8)
    }
  }

  return []
}

function pickNumber(source: unknown, paths: string[]) {
  for (const path of paths) {
    const value = pickByPath(source, path)

    if (typeof value === 'number') {
      return value
    }

    if (typeof value === 'string' && Number.isFinite(Number(value))) {
      return Number(value)
    }
  }

  return null
}

function pickByPath(source: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((current, key) => {
    if (!current || typeof current !== 'object') {
      return undefined
    }

    return (current as Record<string, unknown>)[key]
  }, source)
}
