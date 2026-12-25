'use client'

import { useCallback, useRef, useState } from 'react'
import { MusicAccountNotice } from '@/features/auth/MusicAccountNotice'
import { useAccountState } from '@/features/auth/useAccountState'
import { saveUiStatePatch } from '@/features/auth/accountPreferenceActions'
import { usePlayerActions } from '@/features/player/usePlayerActions'
import { usePlayerStore } from '@/features/player/playerStore'
import { getMusicProviderLabel, getRecommendSectionTitle } from '@/shared/lib/musicProvider'
import { getErrorMessage } from '@/shared/lib/error'
import type { AccountContext, AccountSummary, Track, UiStateData } from '@/shared/contracts'
import type { RecommendSectionKey } from '@/shared/types'
import { Button } from '@/shared/ui/button'
import { FocusTrackCarousel } from './focus-carousel/FocusTrackCarousel'
import { useRecommendSections } from './recommend-page/useRecommendSections'
import { saveTrackFavorite } from './recommend-page/favorite'
import { listCards, recommendCards } from './recommendStore'
import { RecommendSongList } from './song-list/RecommendSongList'

const initialUiState: UiStateData = { scrollMemory: {}, recommendActiveIndexes: { vip: 0, private: 0, treasure: 0, trend: 0 } }

export function RecommendPage() {
  const { session, isSwitching, isHydrated, playerData, favoriteTrackIds, refreshAccount } = useAccountState()
  const current = !isSwitching && isHydrated ? session.activeAccount : null
  if (current?.authorizationStatus !== 'AUTHORIZED') return <MusicAccountNotice />
  const account = current ? { accountId: current.id, revision: session.revision } : undefined
  return <AccountRecommendations
    key={(account?.accountId ?? 'guest') + ':' + session.revision}
    account={account} currentSession={current} favoriteTrackIds={account ? favoriteTrackIds : []}
    uiState={account ? playerData?.uiState.data ?? initialUiState : initialUiState} refreshAccount={refreshAccount}
  />
}

function AccountRecommendations({ account, currentSession, favoriteTrackIds, uiState, refreshAccount }: {
  account?: AccountContext
  currentSession: AccountSummary | null
  favoriteTrackIds: string[]
  uiState: UiStateData
  refreshAccount: () => Promise<void>
}) {
  const currentTrack = usePlayerStore((state) => state.currentTrack)
  const { playTrackFromQueue } = usePlayerActions()
  const { sections, loading, error, retry } = useRecommendSections(account)
  const providerLabel = getMusicProviderLabel(currentSession?.provider)
  const [resolvingTrackId, setResolvingTrackId] = useState<string | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [localIndexes, setIndexes] = useState<UiStateData['recommendActiveIndexes'] | null>(null)
  const indexes = localIndexes ?? uiState.recommendActiveIndexes
  const indexesRef = useRef<UiStateData['recommendActiveIndexes'] | null>(null)
  const favoritePending = useRef(new Set<string>())

  const saveActiveIndex = useCallback((section: RecommendSectionKey, index: number) => {
    const previous = indexesRef.current ?? uiState.recommendActiveIndexes
    if (!account || previous[section] === index) return
    const next = { ...previous, [section]: index }
    indexesRef.current = next
    setIndexes(next)
    void saveUiStatePatch(account, { ...uiState, recommendActiveIndexes: next }).catch((error: unknown) => {
      setErrorMessage(getErrorMessage(error, '推荐位置保存失败。'))
    })
  }, [account, uiState])

  async function handlePlay(track: Track, queue: Track[]) {
    setErrorMessage(null)
    try {
      await playTrackFromQueue({ track, queue, onResolvingChange: setResolvingTrackId })
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return
      setErrorMessage(getErrorMessage(error, '播放失败，可能是版权限制或登录状态失效。'))
    }
  }

  async function handleFavorite(track: Track) {
    if (favoritePending.current.has(track.id)) return
    favoritePending.current.add(track.id)
    setErrorMessage(null)
    try {
      await saveTrackFavorite(account, track, !favoriteTrackIds.includes(track.id))
      await refreshAccount()
    } catch (error) {
      setErrorMessage(getErrorMessage(error, '收藏失败，请先同步远程歌单后再试。'))
    } finally {
      favoritePending.current.delete(track.id)
    }
  }

  return (
    <section className="mx-auto flex min-h-full w-full max-w-6xl flex-col justify-start pb-40 pt-10">
      <p className="text-xs uppercase tracking-[0.28em] text-app-muted">LunarChant Recommendations</p>
      <h2 className="mt-3 text-4xl font-semibold tracking-[-0.04em]">{providerLabel}推荐</h2>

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
          favoriteTrackIds={favoriteTrackIds}
          loading={loading}
          resolvingTrackId={resolvingTrackId}
          sectionKey={card.key}
          selectedIndex={indexes[card.key]}
          saveActiveIndex={saveActiveIndex}
          title={getRecommendSectionTitle(currentSession?.provider, card.key)}
          tracks={sections[card.key]}
          onFavorite={(track) => void handleFavorite(track)}
          onPlay={(track) => void handlePlay(track, sections[card.key])}
        />
      ))}

      <div className="mt-8 grid gap-5 lg:grid-cols-2">
        {listCards.map((card) => (
          <RecommendSongList
            key={card.key}
            currentTrackId={currentTrack?.id}
            favoriteTrackIds={favoriteTrackIds}
            loading={loading}
            resolvingTrackId={resolvingTrackId}
            title={getRecommendSectionTitle(currentSession?.provider, card.key)}
            tracks={sections[card.key]}
            onFavorite={(track) => void handleFavorite(track)}
            onPlay={(track) => void handlePlay(track, sections[card.key])}
          />
        ))}
      </div>
    </section>
  )
}
