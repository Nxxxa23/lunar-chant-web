import { useEffect } from 'react'
import { useAccountState } from '@/features/auth/useAccountState'
import type { AccountContext } from '@/shared/contracts'
import { emptyRecommendState, loadRecommendSections, useRecommendStore } from '../recommendStore'

export function useRecommendSections(account: AccountContext | undefined) {
  const accountId = account?.accountId
  const revision = account?.revision
  const { generation } = useAccountState()
  const result = useRecommendStore()
  const ready = result.generation === generation

  useEffect(() => {
    if (ready || !accountId || revision === undefined) return
    void loadRecommendSections({ accountId, revision }, generation)
  }, [accountId, revision, generation, ready])

  return {
    sections: ready ? result.sections : emptyRecommendState,
    loading: Boolean(account) && !ready,
    error: ready ? result.error : null,
    retry() {
      if (!account) return
      useRecommendStore.setState({ generation: null, error: null })
      void loadRecommendSections(account, generation)
    },
  }
}
