import type { AccountLibrary, Track } from '@/shared/contracts'
import { getQualityOption, isQualityProvider } from '@/shared/lib/playbackQuality'
import { normalizeProviderTrackKey, trackId } from '@/shared/lib/trackContract'
import { requireBinding, requestProvider, withPlatformCredential, internalRequest, requireSiteSession } from '@/server/account/client'
import { checkWriteOrigin, requestIdFor } from '@/server/account/http'
import { PlatformError } from '@/server/platform'
import { platformErrorBody, reportPlatformFailure, withPlatformRequest } from '@/server/platform/request'

export async function musicRequest(request: Request, run: (requestId: string) => Promise<Response | object>) {
  const requestId = requestIdFor(request)
  try {
    checkWriteOrigin(request)
    const result = await withPlatformRequest(requestId, request.signal, () => run(requestId))
    return result instanceof Response ? result : Response.json(result, {
      headers: { 'Cache-Control': 'private, no-store', 'X-Request-Id': requestId },
    })
  } catch (error) {
    const segment = new URL(request.url).pathname.split('/').at(-1) ?? ''
    const operation = ['search', 'recommendations', 'lyrics', 'source', 'membership'].includes(segment) ? segment : 'media'
    if (!(error && typeof error === 'object' && 'status' in error && typeof error.status === 'number' && error.status < 500)) {
      reportPlatformFailure(operation, error, requestId)
    }
    if (error && typeof error === 'object' && 'status' in error && typeof error.status === 'number' &&
      error.status >= 400 && error.status <= 599 && Number.isInteger(error.status) &&
      'code' in error && typeof error.code === 'string' && 'message' in error && typeof error.message === 'string') {
      const body = error instanceof PlatformError ? platformErrorBody(error, operation, requestId) : { code: error.code, message: error.message, requestId }
      return Response.json(body, {
        status: error.status,
        headers: { 'Cache-Control': 'private, no-store', 'X-Request-Id': requestId },
      })
    }
    return Response.json(platformErrorBody(error, operation, requestId), {
      status: 502,
      headers: { 'Cache-Control': 'private, no-store', 'X-Request-Id': requestId },
    })
  }
}

export async function musicAccount(request: Request, provider = requestProvider(request)) {
  const auth = await requireSiteSession(request)
  const binding = requireBinding(auth.session, provider)
  checkExpectedBinding(request, binding)
  return { auth, binding, withPlatform: <T>(run: Parameters<typeof withPlatformCredential<T>>[2]) => withPlatformCredential(auth, provider, run) }
}

export async function accountTrack(request: Request, id: string, requestId: string) {
  const auth = await requireSiteSession(request)
  let track: unknown
  let requestedQuality: unknown
  if (request.method === 'POST') {
    const body: unknown = await request.json().catch(() => { throw new PlatformError(400, 'INVALID_JSON', '请求内容无效') })
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new PlatformError(400, 'INVALID_TRACK', '曲目信息无效')
    }
    if ('track' in body) track = body.track
    if ('quality' in body) requestedQuality = body.quality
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
  const provider = track.provider
  const quality = isQualityProvider(provider) ? getQualityOption(provider, requestedQuality)?.id : undefined
  if (requestedQuality !== undefined && !quality) throw new PlatformError(400, 'INVALID_QUALITY', '该平台不支持此音质')
  const binding = requireBinding(auth.session, provider)
  checkExpectedBinding(request, binding)
  const withPlatform = <T>(run: Parameters<typeof withPlatformCredential<T>>[2]) => withPlatformCredential(auth, provider, run)
  return { auth, binding, withPlatform, track, quality }
}

function checkExpectedBinding(request: Request, binding: { id: string; credentialVersion: string }) {
  const expected = request.headers.get('X-Platform-Account-Id')
  const version = request.headers.get('X-Credential-Version')
  if ((expected !== null || version !== null) && (expected !== binding.id || version !== binding.credentialVersion)) {
    throw new PlatformError(409, 'ACCOUNT_CHANGED', '平台授权已更新，请重试')
  }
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
