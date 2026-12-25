'use client'

import { useMemo, useState } from 'react'
import { Heart, Music2, Search } from 'lucide-react'
import { MusicAccountNotice } from '@/features/auth/MusicAccountNotice'
import { isCurrentAccount, useAccountState } from '@/features/auth/useAccountState'
import { setTrackFavorite } from '@/features/favorites/remoteFavoriteApi'
import { useLibraryPlayback } from '@/features/music/useLibraryPlayback'
import { useListeningHistory } from '@/features/music/useListeningHistory'
import { getErrorMessage } from '@/shared/lib/error'
import { toViewTrack } from '@/shared/lib/trackContract'
import { matchTrackKeyword } from '@/shared/lib/trackUtils'
import { TrackListRow } from '@/shared/ui/TrackListRow'
import type { AccountContext, Track } from '@/shared/contracts'

const MAX_VISIBLE_MUSIC_TRACKS = 100

export function LocalMusicPage() {
  const { session, isHydrated, isSwitching } = useAccountState()
  if (!isHydrated || isSwitching) return null
  const id = isHydrated && !isSwitching ? session.activeAccount?.id : undefined
  const account = id ? { accountId: id, revision: session.revision } : null
  if (!account) return <MusicAccountNotice />
  return <LocalMusic key={account ? `${id}:${account.revision}` : 'guest'} account={account} />
}

function LocalMusic({ account }: { account: AccountContext | null }) {
  const { favoriteTrackIds, refreshAccount } = useAccountState()
  const history = useListeningHistory(account)
  const [listQuery, setListQuery] = useState('')
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [pendingFavorites, setPendingFavorites] = useState<string[]>([])
  const historyTracks = useMemo(() => history.data?.recent.map(({ track }) => track) ?? [], [history.data])
  const rows = useMemo(() => historyTracks.map((track) => ({ track, viewTrack: toViewTrack(track) })), [historyTracks])
  const filteredRows = rows.filter(({ viewTrack }) => matchTrackKeyword(viewTrack, listQuery))
  const favoriteIds = useMemo(() => new Set(favoriteTrackIds), [favoriteTrackIds])
  const playback = useLibraryPlayback(account, historyTracks, setErrorMessage)

  async function handleFavoriteTrack(track: Track, present: boolean) {
    if (!account || !isCurrentAccount(account) || pendingFavorites.includes(track.id)) return
    setErrorMessage(null)
    setPendingFavorites((pending) => [...pending, track.id])
    try {
      await setTrackFavorite(account, track, present)
      if (isCurrentAccount(account)) await refreshAccount()
    } catch (error) {
      if (isCurrentAccount(account)) {
        setErrorMessage(getErrorMessage(error, '收藏失败，请先同步远程歌单后再试。'))
      }
    } finally {
      setPendingFavorites((pending) => pending.filter((id) => id !== track.id))
    }
  }

  return (
    <section className="mx-auto flex min-h-full w-full max-w-6xl flex-col justify-start pb-40 pt-10">
      <div>
        <p className="text-xs uppercase tracking-[0.28em] text-app-muted">LunarChant Music</p>
        <h2 className="mt-3 text-4xl font-semibold tracking-[-0.04em] text-app-text">音乐</h2>
      </div>

      {errorMessage || history.error ? (
        <p role="alert" className="mt-5 rounded-app-xl border border-app-danger-border bg-app-danger-soft px-4 py-3 text-sm text-app-text">
          {errorMessage || history.error}
          {history.error ? (
            <button type="button" className="ml-2 underline" onClick={() => {
              history.retry()
              void refreshAccount().catch(() => {})
            }}>重试</button>
          ) : null}
        </p>
      ) : null}

      <div className="mt-6">
        <div className="mb-4 flex items-center justify-between gap-4">
          <p className="mt-1 text-sm text-app-muted">{filteredRows.length} 首歌曲</p>
          <label className="flex h-10 w-64 shrink-0 items-center gap-2 rounded-app-pill border border-app-border bg-app-panel px-4 text-app-muted backdrop-blur-app-panel focus-within:border-app-border-strong">
            <Search className="size-4 shrink-0" />
            <input
              className="min-w-0 flex-1 bg-transparent text-sm text-app-text outline-none placeholder:text-app-muted"
              placeholder="筛选歌曲"
              value={listQuery}
              onChange={(event) => setListQuery(event.target.value)}
            />
          </label>
        </div>

        {filteredRows.length > 0 ? (
          <div className="space-y-2 shadow-app-panel">
            {filteredRows.slice(0, MAX_VISIBLE_MUSIC_TRACKS).map(({ track, viewTrack }) => {
              const isFavorite = favoriteIds.has(track.id)
              return (
                <TrackListRow
                  key={track.id}
                  active={playback.currentTrackId === track.id}
                  artistClassName="music-track-artist"
                  isResolving={playback.resolvingTrackId === track.id}
                  track={viewTrack}
                  onPlay={() => void playback.play(track)}
                  rightActions={[{
                    ariaLabel: isFavorite ? '取消收藏' : '收藏歌曲',
                    icon: Heart,
                    isActive: isFavorite,
                    key: 'favorite',
                    disabled: pendingFavorites.includes(track.id),
                    onClick: () => void handleFavoriteTrack(track, !isFavorite),
                  }]}
                />
              )
            })}
          </div>
        ) : historyTracks.length > 0 ? (
          <div className="flex min-h-72 items-center justify-center px-8 text-center text-sm text-app-muted">
            没有匹配的歌曲，换个关键词试试。
          </div>
        ) : (
          history.data && !history.error ? <MusicEmptyState /> : null
        )}
      </div>
    </section>
  )
}

function MusicEmptyState() {
  return (
    <div className="flex min-h-72 flex-col items-center justify-center px-8 text-center">
      <div className="flex size-16 items-center justify-center rounded-full bg-app-panel text-app-muted">
        <Music2 className="size-8" />
      </div>
      <h3 className="mt-5 text-lg font-semibold text-app-text">还没有播放记录</h3>
      <p className="mt-2 max-w-md text-sm leading-6 text-app-muted">播放歌曲后，会显示在这个列表里。</p>
    </div>
  )
}
