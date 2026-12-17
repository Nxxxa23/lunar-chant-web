import type { MutableRefObject } from 'react'

export function getSafeAudioDuration(audioDuration: number, fallbackDuration?: number) {
  if (Number.isFinite(audioDuration) && audioDuration > 0) {
    return audioDuration
  }

  if (Number.isFinite(fallbackDuration) && fallbackDuration && fallbackDuration > 0) {
    return fallbackDuration
  }

  return 0
}

export function applyPendingSeekTime(
  audio: HTMLAudioElement,
  pendingSeekTimeRef: MutableRefObject<number | null>,
  duration: number,
) {
  const pendingSeekTime = pendingSeekTimeRef.current
  pendingSeekTimeRef.current = null

  if (pendingSeekTime === null) {
    return null
  }

  const seekTime = duration > 0 ? Math.min(pendingSeekTime, duration) : pendingSeekTime

  try {
    audio.currentTime = seekTime
    if (Math.abs(audio.currentTime - seekTime) < 0.75) {
      pendingSeekTimeRef.current = null
      return audio.currentTime
    }

    pendingSeekTimeRef.current = seekTime
    return seekTime
  } catch {
    pendingSeekTimeRef.current = seekTime
    return seekTime
  }
}

export function shouldWaitForPendingSeek(audio: HTMLAudioElement, pendingSeekTimeRef: MutableRefObject<number | null>) {
  const pendingSeekTime = pendingSeekTimeRef.current

  if (pendingSeekTime === null) {
    return false
  }

  if (Math.abs(audio.currentTime - pendingSeekTime) < 0.75 || audio.currentTime > pendingSeekTime) {
    pendingSeekTimeRef.current = null
    return false
  }

  try {
    audio.currentTime = pendingSeekTime
  } catch {
    // 远程流还不能 seek 时保留 pending，避免把 0 秒写回持久化。
  }

  return true
}
