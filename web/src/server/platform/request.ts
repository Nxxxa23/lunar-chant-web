export class PlatformError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message)
    this.name = 'PlatformError'
  }
}

const PLATFORM_TIMEOUT_MS = 12_000

export async function platformFetch(input: RequestInfo | URL, init: RequestInit = {}) {
  const timeout = AbortSignal.timeout(PLATFORM_TIMEOUT_MS)
  const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout
  try {
    return await fetch(input, { ...init, signal, cache: 'no-store' })
  } catch (error) {
    if (timeout.aborted) throw new PlatformError(504, 'PLATFORM_TIMEOUT', '音乐平台响应超时')
    throw error
  }
}

export async function withPlatformTimeout<T>(promise: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new PlatformError(504, 'PLATFORM_TIMEOUT', '音乐平台响应超时')), PLATFORM_TIMEOUT_MS)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}
