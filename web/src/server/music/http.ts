import { randomUUID } from 'node:crypto'
import type { AccountLibrary, Track } from '@/shared/contracts'
import { normalizeProviderTrackKey, trackId } from '@/shared/lib/trackContract'
import { getActiveCredential, internalRequest, requireActiveAccount } from '@/server/account/client'
import { PlatformError } from '@/server/platform'

export async function musicRequest(request: Request, run: (requestId: string) => Promise<Response | object>) {
  const suppliedId = request.headers.get('X-Request-Id')
  const requestId = suppliedId && /^[a-zA-Z0-9._-]{1,128}$/.test(suppliedId) ? suppliedId : randomUUID()
  try {
    const result = await run(requestId)
    return result instanceof Response ? result : Response.json(result, {
      headers: { 'Cache-Control': 'private, no-store', 'X-Request-Id': requestId },
    })
  } catch (error) {
    if (error && typeof error === 'object' && 'status' in error && typeof error.status === 'number' &&
      error.status >= 400 && error.status <= 599 && Number.isInteger(error.status) &&
      'code' in error && typeof error.code === 'string' && 'message' in error && typeof error.message === 'string') {
      return Response.json({ code: error.code, message: error.message, requestId }, {
        status: error.status,
        headers: { 'Cache-Control': 'private, no-store', 'X-Request-Id': requestId },
      })
    }
    return Response.json({ code: 'PLATFORM_ERROR', message: '音乐平台暂时不可用', requestId }, {
      status: 502,
      headers: { 'Cache-Control': 'private, no-store', 'X-Request-Id': requestId },
    })
  }
}

export async function musicAccount(request: Request) {
  const auth = await requireActiveAccount(request)
  const platform = await getActiveCredential(auth)
  return { auth, platform }
}

export async function accountTrack(request: Request, id: string, requestId: string) {
  const { auth, platform } = await musicAccount(request)
  let track: unknown
  if (request.method === 'POST') {
    const body: unknown = await request.json().catch(() => { throw new PlatformError(400, 'INVALID_JSON', '请求内容无效') })
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new PlatformError(400, 'INVALID_TRACK', '曲目信息无效')
    }
    if ('track' in body) track = body.track
  }
  if (track === undefined) {
    const response = await internalRequest<AccountLibrary>('/me/library', {
      sessionToken: auth.sessionToken, account: auth, requestId,
    })
    track = response.items.find((item) => item.id === id)
    if (!track) throw new PlatformError(404, 'TRACK_NOT_FOUND', '曲目不存在')
  }
  if (!isTrack(track) || track.id !== id ||
    normalizeProviderTrackKey(track.provider, track.providerTrackKey) !== track.providerTrackKey ||
    trackId(track.provider, track.providerTrackKey) !== id) {
    throw new PlatformError(400, 'INVALID_TRACK', '曲目标识或内容不一致')
  }
  if (track.provider !== platform.provider) throw new PlatformError(409, 'ACCOUNT_CHANGED', '当前平台已切换')
  return { auth, platform, track }
}

function isTrack(value: unknown): value is Track {
  if (!value || typeof value !== 'object') return false
  const track = value as Partial<Track>
  return typeof track.id === 'string' && typeof track.providerTrackKey === 'string' &&
    track.providerTrackKey.length > 0 && track.providerTrackKey.length <= 256 &&
    (track.provider === 'netease' || track.provider === 'kugou' || track.provider === 'qq') &&
    typeof track.title === 'string' && Array.isArray(track.artists) &&
    track.artists.every((artist) => typeof artist === 'string') &&
    (typeof track.album === 'string' || track.album === null) &&
    (typeof track.coverUrl === 'string' || track.coverUrl === null) &&
    (track.durationMs === null || (typeof track.durationMs === 'number' && Number.isFinite(track.durationMs) && track.durationMs >= 0)) &&
    !!track.providerData && typeof track.providerData === 'object' && !Array.isArray(track.providerData) &&
    Object.values(track.providerData).every((field) => field === null || ['string', 'number', 'boolean'].includes(typeof field))
}
