import { requestJson } from '@/shared/api/browser'
import type { AccountContext, DiscoveryProvider, HistoryPage, HistorySummary } from '@/shared/contracts'

export function readRecentHistory(account: AccountContext, signal?: AbortSignal, cursor?: string) {
  const params = new URLSearchParams({ limit: '50' })
  if (cursor) params.set('cursor', cursor)
  return requestJson<HistoryPage>('/history?' + params, { account, signal, cache: 'no-store' })
}

export function readHistorySummary(account: AccountContext, provider: DiscoveryProvider, signal?: AbortSignal) {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  return requestJson<HistorySummary>('/history/summary?' + new URLSearchParams({ tz, provider }), {
    account, signal, cache: 'no-store',
  })
}

// 用事件ID拼接时间线，刷新首页时只保留与新首页相连的旧分页。
export function mergeHistory(previous: HistoryPage | null, page: HistoryPage, append = false): HistoryPage {
  if (!previous) return page
  const [head, tail] = append ? [previous, page] : [page, previous]
  const seen = new Set(head.items.map((item) => item.eventId))
  if (!append && (!page.nextCursor || !previous.items.some((item) => seen.has(item.eventId)))) return page
  const extra = tail.items.filter((item) => !seen.has(item.eventId))
  if (!append && !extra.length) return page
  const exhausted = append && (!extra.length || previous.nextCursor === page.nextCursor)
  return { items: [...head.items, ...extra], nextCursor: exhausted ? null : tail.nextCursor }
}
