import { ApiError } from '@/shared/api/browser'
import type { ApiErrorBody } from '@/shared/contracts'

const unspecificCodes = new Set([
  'HTTP_ERROR', 'UPSTREAM_UNAVAILABLE', 'UPSTREAM_REQUEST_REJECTED', 'PLATFORM_ERROR',
  'PLATFORM_INVALID_RESPONSE', 'SERVICE_UNAVAILABLE', 'SOURCE_NOT_FOUND', 'MEDIA_UPSTREAM_ERROR',
  'PLATFORM_ACCESS_DENIED', 'TRACK_ACCESS_RESTRICTED',
])

export function apiErrorMessage(body: ApiErrorBody, operation?: string, retryAfter?: number) {
  const rateLimited = body.code === 'REQUEST_LIMITED' || body.code === 'PLATFORM_RATE_LIMITED'
  const message = rateLimited && retryAfter
    ? '请求过于频繁，请在' + retryAfter + '秒后重试。'
    : body.message
  const unspecific = unspecificCodes.has(body.code)
  const context = operation && (unspecific || ['PLATFORM_TIMEOUT', 'NETWORK_ERROR', 'REQUEST_TIMEOUT', 'PLATFORM_CONNECT_FAILED'].includes(body.code))
    ? operation + '失败。' : ''
  if (!unspecific || !body.requestId) return context + message

  const code = body.platform?.upstreamCode
  const subcode = body.platform?.upstreamSubcode
  const platformCodes = [code === undefined ? '' : '平台码 ' + code, subcode === undefined ? '' : '平台子码 ' + subcode].filter(Boolean)
  return context + message + '（' + [...platformCodes, '请求编号 ' + body.requestId].join('，') + '）'
}

export function getErrorMessage(error: unknown, fallback: string, operation?: string) {
  if (error instanceof ApiError) return apiErrorMessage(error.body, operation, error.retryAfter)
  if (error instanceof Error && !(error instanceof TypeError) && error.message) {
    return error.message
  }

  return fallback
}
