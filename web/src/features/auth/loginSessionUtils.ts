import { ApiError } from '@/shared/api/browser'
import type { MusicProvider } from '@/shared/contracts'

export const providerLabels: Record<MusicProvider, string> = {
  kugou: '酷狗',
  netease: '网易云',
  qq: 'QQ 音乐',
}

export function safeReturnPath(value: string | null) {
  if (!value || !value.startsWith('/') || value.startsWith('//') || /[\\\u0000-\u001f\u007f]/.test(value)) return '/'
  try {
    const url = new URL(value, 'https://local.invalid')
    const path = decodeURIComponent(url.pathname)
    if (url.origin !== 'https://local.invalid' || path.startsWith('//') || path.includes('\\') ||
        /^\/(login|register|api|_next)(\/|$)/i.test(path)) return '/'
    return url.pathname + url.search + url.hash
  } catch {
    return '/'
  }
}

export function authErrorMessage(error: unknown, fallback: string) {
  if (error instanceof ApiError && error.code === 'REQUEST_LIMITED' && error.retryAfter) {
    return `请求过于频繁，请在${error.retryAfter}秒后重试。`
  }
  return error instanceof Error && !(error instanceof TypeError) && error.message
    ? error.message
    : fallback
}
