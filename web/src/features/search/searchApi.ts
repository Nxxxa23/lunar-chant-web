import { requestJson } from '@/shared/api/browser'
import type { AccountContext, SearchHistory, SearchQuery, SearchResult } from '@/shared/contracts'
import { accountGeneration } from '@/features/auth/useAccountState'

export function searchTracks(account: AccountContext, query: SearchQuery, signal?: AbortSignal) {
  const params = new URLSearchParams({
    provider: query.provider, q: query.q.trim(), limit: String(query.limit ?? 20),
  })
  if (query.cursor) params.set('cursor', query.cursor)
  return requestJson<SearchResult>('/music/search?' + params, { account, signal })
}

const historyPath = '/me/search-history'
const pending = new WeakMap<AbortSignal, Promise<unknown>>()

export async function getSearchHistory(account: AccountContext, signal?: AbortSignal) {
  const generation = accountGeneration(account)
  await pending.get(generation)
  return requestJson<SearchHistory>(historyPath, {
    account, signal: signal ? AbortSignal.any([generation, signal]) : generation,
  })
}

// 回车后立刻清空历史时，删除操作要等上一次写入结束。
function changeHistory(account: AccountContext, path: string, method: string, json?: { q: string }) {
  const signal = accountGeneration(account)
  const task = (pending.get(signal) ?? Promise.resolve()).then(() =>
    requestJson<SearchHistory>(path, { account, signal, method, json }),
  )
  pending.set(signal, task.then(() => {}, () => {}))
  return task
}

export function recordSearch(account: AccountContext, q: string) {
  return changeHistory(account, historyPath, 'POST', { q: q.trim() })
}

export function deleteSearch(account: AccountContext, q?: string) {
  const path = q === undefined ? historyPath : historyPath + '?' + new URLSearchParams({ q })
  return changeHistory(account, path, 'DELETE')
}
