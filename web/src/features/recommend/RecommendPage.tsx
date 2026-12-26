'use client'

import { useCallback, useRef, useState } from 'react'
import Link from 'next/link'
import { MUSIC_ACCOUNTS_PATH } from '@/app/navigation'
import { PlatformSelector } from '@/shared/ui/PlatformSelector'
import { defaultRecommendActiveIndexes } from '@/shared/lib/uiState'
import { useAccountState } from '@/features/auth/useAccountState'
import { saveUiStatePatch } from '@/features/auth/accountPreferenceActions'
import { usePlayerActions } from '@/features/player/usePlayerActions'
import { usePlayerStore } from '@/features/player/playerStore'
import { getMusicProviderLabel, getRecommendSectionTitle } from '@/shared/lib/musicProvider'
import { getErrorMessage } from '@/shared/lib/error'
import type { AccountContext, AccountSummary, DiscoveryProvider, Track } from '@/shared/contracts'
import type { RecommendActiveIndexes, RecommendSectionKey } from '@/shared/types'
import { Button } from '@/shared/ui/button'
import { FocusTrackCarousel } from './focus-carousel/FocusTrackCarousel'
import { useRecommendSections } from './recommend-page/useRecommendSections'
import { listCards, preferredProvider, recommendCards } from './recommendStore'
import { RecommendSongList } from './song-list/RecommendSongList'

export function RecommendPage() {
  const { session, playerData, accountDataError } = useAccountState()
  if (!session.user || (!playerData && !accountDataError)) return null
  return <Recommendations key={session.user.id} account={{ accountId: session.user.id, revision: session.revision }}
    initial={preferredProvider(session.accounts, playerData?.uiState.data?.recommendProvider)} />
}

function Recommendations({ account, initial }: { account: AccountContext; initial: DiscoveryProvider }) {
  const { session, playerData } = useAccountState()
  const [provider, setProvider] = useState(initial)
  const binding = session.accounts.find((entry) => entry.provider === provider)
  function change(next: DiscoveryProvider) {
    if (next === provider) return
    setProvider(next)
    void saveUiStatePatch(account, (current) => ({ ...current, recommendProvider: next })).catch(() => {})
  }
  return (
    <section className="mx-auto flex min-h-full w-full max-w-6xl flex-col justify-start pb-40 pt-10">
      <p className="text-xs uppercase tracking-[0.28em] text-app-muted">LunarChant Recommendations</p>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-4xl font-semibold tracking-[-0.04em]">{getMusicProviderLabel(provider)}推荐</h2>
        <PlatformSelector label="推荐平台" value={provider} change={change} />
      </div>
      {binding?.authorizationStatus === 'AUTHORIZED' ? (
        <AccountRecommendations key={binding.id + ':' + binding.credentialVersion}
          account={account} currentSession={binding} provider={provider}
          initial={playerData?.uiState.data?.recommendIndexesByProvider?.[provider] ?? defaultRecommendActiveIndexes} />
      ) : (
        <div className="flex min-h-72 flex-col items-center justify-center gap-4">
          <p className="text-sm text-app-muted">{binding ? '重新授权' : '绑定'}{getMusicProviderLabel(provider)}音乐后即可查看推荐。</p>
          <Button asChild variant="subtle" className="rounded-app-pill">
            <Link href={MUSIC_ACCOUNTS_PATH}>{binding ? '重新授权音乐账号' : '绑定音乐账号'}</Link>
          </Button>
        </div>
      )}
    </section>
  )
}

function AccountRecommendations({ account, currentSession, provider, initial }: {
  account: AccountContext
  currentSession: AccountSummary
  provider: DiscoveryProvider
  initial: RecommendActiveIndexes
}) {
  const currentTrack = usePlayerStore((state) => state.currentTrack)
  const { playTrackFromQueue } = usePlayerActions()
  const { sections, loading, error, retry } = useRecommendSections(account, currentSession)
  const [resolvingTrackId, setResolvingTrackId] = useState<string | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [indexes, setIndexes] = useState(initial)
  const indexesRef = useRef(initial)
  const saveActiveIndex = useCallback((section: RecommendSectionKey, index: number) => {
    const previous = indexesRef.current
    if (previous[section] === index) return
    const next = { ...previous, [section]: index }
    indexesRef.current = next
    setIndexes(next)
    void saveUiStatePatch(account, (state) => ({
      ...state, recommendIndexesByProvider: { ...state.recommendIndexesByProvider, [provider]: next },
    })).catch(() => {})
  }, [account, provider])

  async function handlePlay(track: Track, queue: Track[]) {
    setErrorMessage(null)
    try {
      await playTrackFromQueue({ track, queue, onResolvingChange: setResolvingTrackId })
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return
      setErrorMessage(getErrorMessage(error, '播放失败，可能是版权限制或登录状态失效。'))
    }
  }

  return (
    <>
      {loading ? <p className="sr-only" role="status">正在加载推荐内容</p> : null}
      {error ? (
        <div className="mt-5 flex flex-wrap items-center gap-3">
          <p role="alert" className="text-sm">{error}</p>
          <Button type="button" size="sm" variant="subtle" onClick={retry}>重试加载推荐</Button>
        </div>
      ) : null}

      {errorMessage ? (
        <p className="mt-5 rounded-app-xl border border-app-danger-border bg-app-danger-soft px-4 py-3 text-sm text-app-text">
          {errorMessage}
        </p>
      ) : null}

      {recommendCards.map((card) => (
        <FocusTrackCarousel
          key={card.key}
          currentTrackId={currentTrack?.id}
          loading={loading}
          resolvingTrackId={resolvingTrackId}
          sectionKey={card.key}
          selectedIndex={indexes[card.key]}
          saveActiveIndex={saveActiveIndex}
          title={getRecommendSectionTitle(currentSession?.provider, card.key)}
          tracks={sections[card.key]}
          onPlay={(track) => void handlePlay(track, sections[card.key])}
        />
      ))}

      <div className="mt-8 grid gap-5 lg:grid-cols-2">
        {listCards.map((card) => (
          <RecommendSongList
            key={card.key}
            currentTrackId={currentTrack?.id}
            loading={loading}
            resolvingTrackId={resolvingTrackId}
            title={getRecommendSectionTitle(currentSession?.provider, card.key)}
            tracks={sections[card.key]}
            onPlay={(track) => void handlePlay(track, sections[card.key])}
          />
        ))}
      </div>
    </>
  )
}
