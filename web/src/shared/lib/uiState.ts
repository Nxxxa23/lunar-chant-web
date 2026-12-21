import type { PersistedUiState, RecommendActiveIndexes } from '../types/persistence'

export const defaultRecommendActiveIndexes: RecommendActiveIndexes = {
  vip: 0,
  private: 0,
  treasure: 0,
  trend: 0,
}

export const defaultUiState: PersistedUiState = {
  scrollMemory: {},
  recommendActiveIndexes: defaultRecommendActiveIndexes,
}

export function normalizeUiState(value: unknown): PersistedUiState {
  if (!isRecord(value)) {
    return defaultUiState
  }

  return {
    scrollMemory: normalizeScrollMemory(value.scrollMemory),
    recommendActiveIndexes: normalizeRecommendActiveIndexes(value.recommendActiveIndexes),
  }
}

export function normalizeScrollMemory(value: unknown): Record<string, number> {
  if (!isRecord(value)) {
    return {}
  }

  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, number] => typeof entry[0] === 'string' && typeof entry[1] === 'number' && Number.isFinite(entry[1]) && entry[1] >= 0,
    ),
  )
}

export function normalizeRecommendActiveIndexes(value: unknown): RecommendActiveIndexes {
  const record = isRecord(value) ? value : {}

  return {
    vip: toSafeIndex(record.vip),
    private: toSafeIndex(record.private),
    treasure: toSafeIndex(record.treasure),
    trend: toSafeIndex(record.trend),
  }
}

function toSafeIndex(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
