import type { Track } from '@/shared/types'

export function matchTrackKeyword(track: Track, keyword: string) {
  const normalizedKeyword = keyword.trim().toLowerCase()

  if (!normalizedKeyword) {
    return true
  }

  return [track.title, track.artist, track.album].some((value) => safeLowerText(value).includes(normalizedKeyword))
}

export function safeLowerText(value: unknown) {
  return typeof value === 'string' ? value.toLowerCase() : ''
}
