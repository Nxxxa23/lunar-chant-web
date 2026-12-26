import { AsyncLocalStorage } from 'node:async_hooks'

export class PlatformError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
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

function operationSignal(signal?: AbortSignal) {
  const signals = [AbortSignal.timeout(PLATFORM_TIMEOUT_MS)]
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
  console.warn('[music-platform]', { requestId, operation, status, code })
}

export function upstreamFailure(status: number) {
  if (status === 429) return new PlatformError(429, 'PLATFORM_RATE_LIMITED', '音乐平台请求过于频繁，请稍后重试')
  if (status === 504) return new PlatformError(504, 'PLATFORM_TIMEOUT', '音乐平台响应超时')
  return new PlatformError(502, 'UPSTREAM_UNAVAILABLE', '音乐平台暂时不可用')
}

export async function platformFetch(input: RequestInfo | URL, init: RequestInit = {}) {
  const signal = operationSignal(init.signal ?? undefined)
  try {
    return await fetch(input, { redirect: 'error', ...init, signal, cache: 'no-store' })
  } catch {
    if (signal.aborted) throw platformAbort(signal)
    const failure = upstreamFailure(502)
    reportPlatformFailure('transport', failure)
    throw failure
  }
}

export async function withPlatformTimeout<T>(run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const signal = operationSignal()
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
