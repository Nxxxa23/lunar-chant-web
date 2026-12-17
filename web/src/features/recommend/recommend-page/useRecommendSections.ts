import { useEffect, useState } from 'react'
import { requestJson } from '@/shared/api/browser'
import type { AccountContext, RecommendationResult } from '@/shared/contracts'
import { emptyRecommendState, useRecommendStore } from '../recommendStore'

export function useRecommendSections(account: AccountContext | undefined) {
  const accountId = account?.accountId
  const revision = account?.revision
  const scope = account ? account.accountId + ':' + account.revision : null
  const cachedScope = useRecommendStore((state) => state.scope)
  const cachedSections = useRecommendStore((state) => state.sections)
  const save = useRecommendStore((state) => state.save)
  const [failure, setFailure] = useState<{ scope: string; message: string } | null>(null)

  useEffect(() => {
    if (!scope || !accountId || revision === undefined || scope === cachedScope) return
    const controller = new AbortController()
    void requestJson<RecommendationResult>('/music/recommendations', {
      account: { accountId, revision }, signal: controller.signal,
    }).then((result) => {
      if (!controller.signal.aborted) save(scope, result)
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setFailure({
        scope, message: error instanceof Error ? error.message : '推荐内容加载失败。',
      })
    })
    return () => controller.abort()
  }, [accountId, revision, scope, cachedScope, save])

  return {
    sections: scope && scope === cachedScope ? cachedSections : emptyRecommendState,
    loadingMessage: !scope ? '登录音乐账号后，这里会显示当前账号的推荐内容。'
      : scope === cachedScope ? '' : failure?.scope === scope ? failure.message : '正在加载推荐内容...',
  }
}
