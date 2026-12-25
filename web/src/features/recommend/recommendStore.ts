import { create } from 'zustand'
import { requestJson } from '@/shared/api/browser'
import type { AccountContext, RecommendationResult, Track } from '@/shared/contracts'
import type { RecommendSectionKey } from '@/shared/types'

export type { RecommendSectionKey } from '@/shared/types'

export const recommendCards = [{ key: 'vip' }, { key: 'private' }] as const
export const listCards = [{ key: 'treasure' }, { key: 'trend' }] as const
export type RecommendState = Record<RecommendSectionKey, Track[]>

export const emptyRecommendState: RecommendState = { vip: [], private: [], treasure: [], trend: [] }

export const useRecommendStore = create<{
  generation: AbortSignal | null
  sections: RecommendState
  error: string | null
}>(() => ({
  generation: null,
  sections: emptyRecommendState,
  error: null,
}))

let pending: { generation: AbortSignal; request: Promise<void> } | undefined

export function loadRecommendSections(account: AccountContext, generation: AbortSignal) {
  if (generation.aborted || useRecommendStore.getState().generation === generation) return Promise.resolve()
  if (pending?.generation === generation) return pending.request

  const request = requestJson<RecommendationResult>('/music/recommendations', { account, signal: generation }).then((result) => {
    const sections = { ...emptyRecommendState }
    for (const section of result.sections) sections[section.key] = section.items
    if (!generation.aborted) useRecommendStore.setState({ generation, sections, error: null })
  }).catch((error: unknown) => {
    if (!generation.aborted) useRecommendStore.setState({
      generation,
      sections: emptyRecommendState,
      error: error instanceof Error ? error.message : '推荐内容加载失败。',
    })
  }).finally(() => {
    if (pending?.request === request) pending = undefined
  })

  pending = { generation, request }
  return request
}
