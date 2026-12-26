import { ApiError } from '@/shared/api/browser'
import { getErrorMessage } from '@/shared/lib/error'

const restrictions = new Set([
  'TRACK_VIP_REQUIRED', 'TRACK_PURCHASE_REQUIRED', 'TRACK_REGION_RESTRICTED', 'TRACK_COPYRIGHT_RESTRICTED',
  'TRACK_PLAY_LIMIT_REACHED', 'TRACK_ACCESS_RESTRICTED', 'PLATFORM_VERIFICATION_REQUIRED',
])

export function playbackFailure(error: unknown, fallback: string) {
  if (!(error instanceof ApiError)) return { message: fallback, retry: true }
  return { message: getErrorMessage(error, fallback), retry: !restrictions.has(error.code) }
}

export function audioFailureMessage(mediaError: MediaError | null, error?: unknown) {
  if (error instanceof DOMException && error.name === 'NotAllowedError') {
    return '浏览器阻止了播放，请点击「重试播放」。'
  }
  switch (mediaError?.code) {
    case 2: return '音频传输中断，请检查网络后重试。'
    case 3: return '浏览器无法解码这首歌的音频。'
    case 4: return '浏览器无法识别这首歌的音频格式。'
    default: return '音频暂时无法播放，请重试。'
  }
}

export type PlaybackFailure = ReturnType<typeof playbackFailure>
