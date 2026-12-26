import { AsyncLocalStorage } from 'node:async_hooks'
import type { ApiErrorBody, PlatformErrorDetails } from '@/shared/contracts'

export class PlatformError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly details?: PlatformErrorDetails) {
    super(message)
    this.name = 'PlatformError'
  }
}

export function rejectedPlatformCredential() {
  return new PlatformError(409, 'PLATFORM_REAUTH_REQUIRED', '音乐账号需要重新授权')
}

export function isRejectedPlatformCredential(error: unknown) {
  return error instanceof Error && 'code' in error && error.code === 'PLATFORM_REAUTH_REQUIRED'
}

const PLATFORM_TIMEOUT_MS = 12_000
const PLATFORM_OPERATION_MS = 20_000
const platformContext = new AsyncLocalStorage<{ requestId: string; signal: AbortSignal }>()

export function withPlatformRequest<T>(requestId: string, signal: AbortSignal, run: () => Promise<T>, timeoutMs = PLATFORM_OPERATION_MS) {
  const deadline = AbortSignal.timeout(timeoutMs)
  return platformContext.run({ requestId, signal: AbortSignal.any([deadline, signal]) }, run)
}

function operationSignal(signal?: AbortSignal, timeoutMs = PLATFORM_TIMEOUT_MS) {
  const signals = [AbortSignal.timeout(timeoutMs)]
  const context = platformContext.getStore()
  if (context) signals.push(context.signal)
  if (signal) signals.push(signal)
  return AbortSignal.any(signals)
}

function platformAbort(signal: AbortSignal) {
  return signal.reason instanceof Error && signal.reason.name === 'TimeoutError'
    ? new PlatformError(504, 'PLATFORM_TIMEOUT', '音乐平台响应超时')
    : signal.reason
}

export function reportPlatformFailure(operation: string, error: unknown, requestId = platformContext.getStore()?.requestId) {
  if (error instanceof Error && error.name === 'AbortError') return
  const details = error && typeof error === 'object' ? error : {}
  const status = 'status' in details && typeof details.status === 'number' ? details.status : undefined
  const code = 'code' in details && typeof details.code === 'string' && /^[A-Z0-9_]+$/.test(details.code) ? details.code : undefined
  console.warn('[music-platform] ' + JSON.stringify({
    requestId, operation, status, code, platform: error instanceof PlatformError ? error.details : undefined,
  }))
}

export function upstreamFailure(status: number, details?: PlatformErrorDetails) {
  if (status === 429) return new PlatformError(429, 'PLATFORM_RATE_LIMITED', '音乐平台请求过于频繁，请稍后重试。', details)
  if (status === 408 || status === 504) return new PlatformError(504, 'PLATFORM_TIMEOUT', '音乐平台响应超时，请重试。', details)
  if (status === 401 || status === 403) return new PlatformError(403, 'PLATFORM_ACCESS_DENIED', '音乐平台拒绝了这次请求。', details)
  return new PlatformError(502, 'UPSTREAM_UNAVAILABLE', '音乐平台未能完成这次请求，请稍后重试。', details)
}

export function platformErrorBody(error: unknown, operation: string, requestId: string): ApiErrorBody {
  if (error instanceof PlatformError) {
    return { code: error.code, message: error.message, requestId, platform: error.details ?? { operation } }
  }
  return { code: 'PLATFORM_ERROR', message: '本站未能处理这次音乐请求，请稍后重试。', requestId, platform: { operation } }
}

const connectionErrors: Record<string, string> = {
  ENOTFOUND: '无法解析音乐平台服务器地址，请稍后重试。',
  EAI_AGAIN: '解析音乐平台服务器地址超时，请稍后重试。',
  ECONNREFUSED: '音乐平台拒绝了网络连接，请稍后重试。',
  ECONNRESET: '音乐平台的网络连接中断，请重试。',
  CERT_HAS_EXPIRED: '音乐平台服务器的证书已过期。',
  ERR_TLS_CERT_ALTNAME_INVALID: '音乐平台服务器的证书与域名不匹配。',
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: '无法验证音乐平台服务器的证书。',
}

export function platformConnectionError(code?: string, details: PlatformErrorDetails = { operation: 'transport' }) {
  const connectionCode = code && (Object.hasOwn(connectionErrors, code) || code === 'ETIMEDOUT' || code === 'UND_ERR_CONNECT_TIMEOUT') ? code : undefined
  if (connectionCode === 'ETIMEDOUT' || connectionCode === 'UND_ERR_CONNECT_TIMEOUT') {
    return upstreamFailure(504, { ...details, connectionCode })
  }
  return new PlatformError(502, 'PLATFORM_CONNECT_FAILED',
    (connectionCode && connectionErrors[connectionCode]) || '本站无法连接音乐平台，请稍后重试。', { ...details, connectionCode })
}

export async function platformFetch(input: RequestInfo | URL, init: RequestInit = {}) {
  const signal = operationSignal(init.signal ?? undefined)
  try {
    return await fetch(input, { redirect: 'error', ...init, signal, cache: 'no-store' })
  } catch (error) {
    if (signal.aborted) throw platformAbort(signal)
    const cause = error instanceof Error ? error.cause : undefined
    const code = cause && typeof cause === 'object' && 'code' in cause && typeof cause.code === 'string' ? cause.code : undefined
    const failure = platformConnectionError(code)
    reportPlatformFailure('transport', failure)
    throw failure
  }
}

export async function withPlatformTimeout<T>(run: (signal: AbortSignal) => Promise<T>, deadline?: AbortSignal, timeoutMs = PLATFORM_TIMEOUT_MS): Promise<T> {
  const signal = operationSignal(deadline, timeoutMs)
  if (signal.aborted) throw platformAbort(signal)
  let onAbort: (() => void) | undefined
  try {
    const aborted = new Promise<never>((_, reject) => {
      onAbort = () => reject(platformAbort(signal))
      signal.addEventListener('abort', onAbort, { once: true })
    })
    return await Promise.race([aborted, run(signal)])
  } finally {
    if (onAbort) signal.removeEventListener('abort', onAbort)
  }
}
