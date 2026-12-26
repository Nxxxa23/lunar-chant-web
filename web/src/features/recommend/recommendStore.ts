import { create } from 'zustand'
import { requestJson } from '@/shared/api/browser'
import type { AccountContext, AccountSummary, DiscoveryProvider, RecommendationResult, Track } from '@/shared/contracts'
import type { RecommendSectionKey } from '@/shared/types'
import { apiErrorMessage, getErrorMessage } from '@/shared/lib/error'
import { getMusicProviderLabel } from '@/shared/lib/musicProvider'
import { membershipFromPlaybackMessage } from '@/shared/lib/trackContract'

export type { RecommendSectionKey } from '@/shared/types'

export const recommendCards = [{ key: 'vip' }, { key: 'private' }] as const
export const listCards = [{ key: 'treasure' }, { key: 'trend' }] as const
export type RecommendState = Record<RecommendSectionKey, Track[]>

export const emptyRecommendState: RecommendState = { vip: [], private: [], treasure: [], trend: [] }
type RecommendIssues = Partial<Record<RecommendSectionKey, string>>

export const useRecommendStore = create<{
  bindingKey: string | null
  generation: AbortSignal | null
  sections: RecommendState
  issues: RecommendIssues
  error: string | null
}>(() => ({
  bindingKey: null,
  generation: null,
  sections: emptyRecommendState,
  issues: {},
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

export function rememberRecommendRestriction(trackId: string, code: string, message: string) {
  const requirement = code === 'TRACK_VIP_REQUIRED' ? 'vip' : code === 'TRACK_PURCHASE_REQUIRED' ? 'purchase' : undefined
  if (!requirement) return
  const { sections } = useRecommendStore.getState()
  const updated = { ...sections }
  for (const { key } of [...recommendCards, ...listCards]) {
    updated[key] = sections[key].map((track) => {
      if (track.id !== trackId) return track
      const providerData: Track['providerData'] = { ...track.providerData, playbackRequirement: requirement }
      const membership = membershipFromPlaybackMessage(track.provider, message)
      if (requirement === 'purchase') delete providerData.playbackMembership
      else if (membership) providerData.playbackMembership = membership
      return { ...track, providerData }
    })
  }
  useRecommendStore.setState({ sections: updated })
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
    const issues: RecommendIssues = {}
    for (const section of result.sections) {
      sections[section.key] = section.items
      if (section.error) issues[section.key] = apiErrorMessage(section.error)
    }
    if (!signal.aborted) useRecommendStore.setState({ generation, bindingKey: key, sections, issues, error: null })
  }).catch((error: unknown) => {
    if (!signal.aborted) useRecommendStore.setState({
      generation,
      bindingKey: key,
      sections: emptyRecommendState,
      issues: {},
      error: getErrorMessage(error, '推荐内容加载失败，请重试。', '加载' + getMusicProviderLabel(binding.provider) + '推荐'),
    })
  }).finally(() => {
    if (pending?.request === request) pending = undefined
  })

  pending = { generation, key, request, controller }
  return request
}
