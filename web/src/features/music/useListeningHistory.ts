'use client'

import { useEffect, useState } from 'react'
import { useAccountState } from '@/features/auth/useAccountState'
import type { AccountContext } from '@/shared/contracts'
import { getErrorMessage } from '@/shared/lib/error'
import { readHistorySummary, readRecentHistory } from './historyApi'

export function useListeningHistory(account: AccountContext | null) {
  const { session, listeningHistory, publishHistory, generation, isHydrated, isSwitching } = useAccountState()
  const id = isHydrated && !isSwitching && session.activeAccount?.id === account?.accountId &&
    session.revision === account?.revision ? account?.accountId : undefined
  const revision = account?.revision
  const [retry, setRetry] = useState(0)
  const [error, setError] = useState<{ generation: AbortSignal; message: string } | null>(null)

  useEffect(() => {
    if (!id || revision === undefined) return
    const scope = { accountId: id, revision }
    let pending: AbortController | undefined
    async function reload() {
      pending?.abort()
      const controller = new AbortController()
      pending = controller
      const signal = AbortSignal.any([generation, controller.signal])
      try {
        const [recent, summary] = await Promise.all([readRecentHistory(scope, signal), readHistorySummary(scope, signal)])
        if (signal.aborted) return
        publishHistory(scope, { recent, summary })
        setError(null)
      } catch (failure) {
        if (!signal.aborted) setError({
          generation, message: getErrorMessage(failure, '播放记录加载失败，请稍后重试。'),
        })
      }
    }
    void reload()
    window.addEventListener('focus', reload)
    return () => {
      pending?.abort()
      window.removeEventListener('focus', reload)
    }
  }, [id, revision, generation, publishHistory, retry])

  return {
    data: id ? listeningHistory : null,
    error: id && error?.generation === generation ? error.message : null,
    retry: () => setRetry((current) => current + 1),
  }
}
