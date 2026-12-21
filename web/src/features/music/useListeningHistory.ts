'use client'

import { useEffect, useState } from 'react'
import { isCurrentAccount } from '@/features/auth/useAccountState'
import { getErrorMessage } from '@/shared/lib/error'
import type { AccountContext, HistorySummary } from '@/shared/contracts'
import { readHistorySummary, readRecentHistory, type HistoryItem } from './historyApi'

type ListeningHistory = {
  recent: HistoryItem[]
  summary: HistorySummary | null
}

export function useListeningHistory(account: AccountContext | null, includeSummary = false) {
  const accountId = account?.accountId
  const revision = account?.revision
  const [data, setData] = useState<ListeningHistory | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [version, setVersion] = useState(0)

  useEffect(() => {
    if (accountId === undefined || revision === undefined) return
    const scope = { accountId, revision }
    const controller = new AbortController()
    const signal = controller.signal

    void Promise.all([
      readRecentHistory(scope, signal),
      includeSummary ? readHistorySummary(scope, signal) : null,
    ]).then(([recent, summary]) => {
      if (signal.aborted || !isCurrentAccount(scope)) return
      setData({ recent, summary })
      setError(null)
    }).catch((failure: unknown) => {
      if (!signal.aborted && isCurrentAccount(scope)) {
        setError(getErrorMessage(failure, '播放记录加载失败，请稍后重试。'))
      }
    })
    return () => controller.abort()
  }, [accountId, revision, includeSummary, version])

  useEffect(() => {
    if (accountId === undefined) return
    const reload = () => setVersion((previous) => previous + 1)
    window.addEventListener('focus', reload)
    return () => window.removeEventListener('focus', reload)
  }, [accountId])

  return {
    data,
    error,
    isLoading: account !== null && data === null && error === null,
    retry() {
      setError(null)
      setVersion((previous) => previous + 1)
    },
  }
}
