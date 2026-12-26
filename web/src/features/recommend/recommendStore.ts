import { create } from 'zustand'
import { requestJson } from '@/shared/api/browser'
import type { AccountContext, AccountSummary, DiscoveryProvider, RecommendationResult, Track } from '@/shared/contracts'
import type { RecommendSectionKey } from '@/shared/types'

export type { RecommendSectionKey } from '@/shared/types'

export const recommendCards = [{ key: 'vip' }, { key: 'private' }] as const
export const listCards = [{ key: 'treasure' }, { key: 'trend' }] as const
export type RecommendState = Record<RecommendSectionKey, Track[]>

export const emptyRecommendState: RecommendState = { vip: [], private: [], treasure: [], trend: [] }

export const useRecommendStore = create<{
  bindingKey: string | null
  generation: AbortSignal | null
  sections: RecommendState
  error: string | null
}>(() => ({
  bindingKey: null,
  generation: null,
  sections: emptyRecommendState,
  error: null,
}))

export function preferredProvider(accounts: AccountSummary[], saved?: DiscoveryProvider): DiscoveryProvider {
  const available = accounts.filter((binding) => binding.provider !== 'qq')
  const initial = available.find((binding) => binding.authorizationStatus === 'AUTHORIZED') ?? available[0]
  return saved ?? (initial?.provider === 'kugou' ? 'kugou' : 'netease')
}

export function recommendKey(binding?: AccountSummary | null) {
  return binding ? [binding.provider, binding.id, binding.credentialVersion].join(':') : null
}

let pending: { generation: AbortSignal; key: string; request: Promise<void>; controller: AbortController } | undefined

export function loadRecommendSections(account: AccountContext, generation: AbortSignal, binding?: AccountSummary | null) {
  const key = recommendKey(binding)
  const state = useRecommendStore.getState()
  if (binding?.authorizationStatus !== 'AUTHORIZED' || !key || generation.aborted || (state.generation === generation && state.bindingKey === key)) return Promise.resolve()
  if (pending?.generation === generation && pending.key === key) return pending.request
  pending?.controller.abort()
  const controller = new AbortController()
  const signal = AbortSignal.any([generation, controller.signal])
  const request = requestJson<RecommendationResult>('/music/recommendations?provider=' + binding.provider, {
    account, signal,
    headers: { 'X-Platform-Account-Id': binding.id, 'X-Credential-Version': binding.credentialVersion },
  }).then((result) => {
    const sections = { ...emptyRecommendState }
    for (const section of result.sections) sections[section.key] = section.items
    if (!signal.aborted) useRecommendStore.setState({ generation, bindingKey: key, sections, error: null })
  }).catch((error: unknown) => {
    if (!signal.aborted) useRecommendStore.setState({
      generation,
      bindingKey: key,
      sections: emptyRecommendState,
      error: error instanceof Error ? error.message : '推荐内容加载失败。',
    })
  }).finally(() => {
    if (pending?.request === request) pending = undefined
  })

  pending = { generation, key, request, controller }
  return request
}
