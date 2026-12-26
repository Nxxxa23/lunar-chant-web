import { useEffect } from 'react'
import { useAccountState } from '@/features/auth/useAccountState'
import type { AccountContext, AccountSummary } from '@/shared/contracts'
import { recommendKey, emptyRecommendState, loadRecommendSections, useRecommendStore } from '../recommendStore'

export function useRecommendSections(account: AccountContext | undefined, binding?: AccountSummary | null) {
  const accountId = account?.accountId
  const revision = account?.revision
  const { generation } = useAccountState()
  const result = useRecommendStore()
  const ready = result.generation === generation && result.bindingKey === recommendKey(binding)

  useEffect(() => {
    if (ready || !accountId || revision === undefined) return
    void loadRecommendSections({ accountId, revision }, generation, binding)
  }, [accountId, revision, generation, ready, binding])

  return {
    sections: ready ? result.sections : emptyRecommendState,
    issues: ready ? result.issues : {},
    loading: Boolean(account) && !ready,
    error: ready ? result.error : null,
    retry() {
      if (!account) return
      useRecommendStore.setState({ generation: null, error: null })
      void loadRecommendSections(account, generation, binding)
    },
  }
}
