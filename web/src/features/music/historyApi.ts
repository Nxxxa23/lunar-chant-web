import { requestJson } from '@/shared/api/browser'
import type { AccountContext, HistorySummary, Track } from '@/shared/contracts'

export type HistoryItem = { track: Track; playedAt: string }

export async function readRecentHistory(account: AccountContext, signal?: AbortSignal) {
  const result = await requestJson<{ items: HistoryItem[]; nextCursor: string | null }>('/history?limit=500', {
    account, signal, cache: 'no-store',
  })
  return result.items
}

export function readHistorySummary(account: AccountContext, signal?: AbortSignal) {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  return requestJson<HistorySummary>(`/history/summary?${new URLSearchParams({ tz })}`, {
    account, signal, cache: 'no-store',
  })
}
