import { PlatformError, withPlatformTimeout, upstreamFailure, rejectedPlatformCredential } from './request'
import { login_status, requestCgi, type ApiResponse } from 'qqmusic-api-enhanced'

// Keep direct SDK sessions distinct from both legacy bindings and opaque gateway tickets.
const prefix = 'qq-sdk:v1:'

export function sdkCredential(cookie: string) {
  if (!cookie.trim() || /[\r\n]/.test(cookie)) throw invalidQqResponse('qq-session')
  return prefix + cookie
}

export function sdkSession(credential: string) {
  if (!credential.startsWith(prefix)) return undefined
  const value = credential.slice(prefix.length)
  if (!value.trim() || /[\r\n]/.test(value)) throw invalidQqResponse('qq-session')
  return value
}

export async function checkQqRejection(cookie: string, code: unknown) {
  if (code !== 1000) return
  const check = await qqCall('qq-login-profile', () => login_status({ cookie }))
  if (!check.isLogin && check.data?.code === 1000) throw rejectedPlatformCredential()
}

export async function qqRead(cookie: string, operation: string, module: string, method: string, params: Record<string, unknown>) {
  const body = await qqCall(operation, () => requestCgi<Record<string, unknown>>(module, method, params, {
    cookie, platform: 'web', ...(params.guid ? { guid: params.guid } : {}),
  }))
  const subcode = body.subcode ?? body.subCode
  if ((body.code != null && body.code !== 0) || (subcode != null && subcode !== 0)) {
    await checkQqRejection(cookie, body.code)
    throw invalidQqResponse(operation, typeof body.code === 'number' ? body.code : undefined,
      typeof subcode === 'number' ? subcode : undefined)
  }
  return body
}

export function invalidQqResponse(operation: string, upstreamCode?: number, upstreamSubcode?: number) {
  return new PlatformError(502, 'PLATFORM_INVALID_RESPONSE', 'QQ音乐返回的数据不完整，请稍后重试。', {
    provider: 'qq', operation, upstreamCode, upstreamSubcode,
  })
}

export async function qqCall<T>(operation: string, run: (signal: AbortSignal) => Promise<ApiResponse<T>>, timeoutMs?: number) {
  try {
    const result = await withPlatformTimeout(run, undefined, timeoutMs)
    if (result.status !== 200) throw upstreamFailure(result.status, { provider: 'qq', operation, upstreamStatus: result.status })
    if (!result.body || typeof result.body !== 'object') throw invalidQqResponse(operation)
    return result.body
  } catch (error) {
    if (error instanceof PlatformError || (error instanceof Error && error.name === 'AbortError')) throw error
    // Never pass through SDK errors: they can include a request URL or session data.
    throw upstreamFailure(502, { provider: 'qq', operation })
  }
}
