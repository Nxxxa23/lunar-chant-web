import type { PersistedUiState, RecommendActiveIndexes } from '../types/persistence'

export const defaultRecommendActiveIndexes: RecommendActiveIndexes = {
  vip: 0,
  private: 0,
  treasure: 0,
  trend: 0,
}

export const defaultUiState: PersistedUiState = {
  scrollMemory: {},
}

export function normalizeUiState(value: unknown): PersistedUiState {
  if (!isRecord(value)) {
    return defaultUiState
  }

  const filter = value.favoriteFilter
  const provider = isRecord(filter) ? filter.provider : null
  return {
    ...(isProvider(value.searchProvider) && { searchProvider: value.searchProvider }),
    ...(isProvider(value.recommendProvider) && { recommendProvider: value.recommendProvider }),
    ...(isProvider(value.rankingProvider) && { rankingProvider: value.rankingProvider }),
    ...(isRecord(value.recommendIndexesByProvider) && {
      recommendIndexesByProvider: Object.fromEntries(
        Object.entries(value.recommendIndexesByProvider)
          .filter(([key]) => isProvider(key))
          .map(([key, indexes]) => [key, normalizeRecommendActiveIndexes(indexes)]),
      ),
    }),
    ...(isRecord(filter) && typeof filter.query === 'string' &&
      (provider === 'all' || provider === 'netease' || provider === 'kugou' || provider === 'qq')
      ? { favoriteFilter: { provider, query: filter.query } } : {}),
    scrollMemory: normalizeScrollMemory(value.scrollMemory),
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

function isProvider(value: unknown) {
  return value === 'netease' || value === 'kugou'
}

function toSafeIndex(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
