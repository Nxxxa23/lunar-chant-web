import { create } from 'zustand'
import type { RecommendationResult, Track } from '@/shared/contracts'
import type { RecommendSectionKey } from '@/shared/types'

export type { RecommendSectionKey } from '@/shared/types'

export const recommendCards = [{ key: 'vip' }, { key: 'private' }] as const
export const listCards = [{ key: 'treasure' }, { key: 'trend' }] as const
export type RecommendState = Record<RecommendSectionKey, Track[]>

export const emptyRecommendState: RecommendState = { vip: [], private: [], treasure: [], trend: [] }

export const useRecommendStore = create<{
  scope: string | null
  sections: RecommendState
  save: (scope: string, result: RecommendationResult) => void
}>((set) => ({
  scope: null,
  sections: emptyRecommendState,
  save: (scope, result) => {
    const sections = { ...emptyRecommendState }
    for (const section of result.sections) sections[section.key] = section.items
    set({ scope, sections })
  },
}))
