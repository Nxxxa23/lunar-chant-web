export function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

export function normalizeColorInput(value: string) {
  const normalized = value.startsWith('#') ? value : `#${value}`

  if (/^#[0-9a-fA-F]{6}$/.test(normalized)) {
    return normalized.toLowerCase()
  }

  return null
}

export function hexToRgb(hex: string) {
  const normalized = normalizeColorInput(hex) ?? '#ffffff'

  return {
    red: Number.parseInt(normalized.slice(1, 3), 16),
    green: Number.parseInt(normalized.slice(3, 5), 16),
    blue: Number.parseInt(normalized.slice(5, 7), 16),
  }
}

export function hexToRgba(hex: string, alpha: number) {
  const { red, green, blue } = hexToRgb(hex)

  return `rgba(${red}, ${green}, ${blue}, ${clamp(alpha, 0, 1)})`
}

export function seekByPointer(clientX: number, element: HTMLElement, duration: number) {
  const rect = element.getBoundingClientRect()
  const ratio = clamp((clientX - rect.left) / rect.width, 0, 1)

  return (duration || 0) * ratio
}

export function getSafeDuration(duration: number, trackDuration?: number | null) {
  if (Number.isFinite(duration) && duration > 0) {
    return duration
  }

  if (Number.isFinite(trackDuration) && (trackDuration ?? 0) > 0) {
    return trackDuration ?? 0
  }

  return 0
}

export function formatDuration(totalSeconds: number) {
  if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) {
    return '00:00'
  }

  const minutes = Math.floor(totalSeconds / 60)
  const seconds = Math.floor(totalSeconds % 60)

  return `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`
}

export function formatLyricSyncOffset(offsetMs: number) {
  if (offsetMs === 0) {
    return '0ms'
  }

  return offsetMs > 0 ? `提前 ${offsetMs}ms` : `延后 ${Math.abs(offsetMs)}ms`
}
