'use client'

import { useEffect, useRef, useState } from 'react'
import { Heart, Loader2, Play, Search } from 'lucide-react'
import { MusicAccountNotice } from '@/features/auth/MusicAccountNotice'
import { useAccountState } from '@/features/auth/useAccountState'
import { usePlayerActions } from '@/features/player/usePlayerActions'
import { saveTrackFavorite } from '@/features/recommend/recommend-page/favorite'
import { requestJson } from '@/shared/api/browser'
import type { AccountContext, SearchResult, Track } from '@/shared/contracts'
import { getErrorMessage } from '@/shared/lib/error'
import { cn } from '@/shared/lib/utils'
import { Button } from '@/shared/ui/button'
import { CachedImage } from '@/shared/ui/CachedImage'

const SEARCH_DEBOUNCE_DELAY = 280

export function AppSearchBar() {
  const { session, isSwitching, isHydrated, favoriteTrackIds, refreshAccount } = useAccountState()
  const current = isHydrated && !isSwitching ? session.activeAccount : null
  const account = current?.authorizationStatus === 'AUTHORIZED' ? { accountId: current.id, revision: session.revision } : undefined
  return <AccountSearch key={(current?.id ?? 'guest') + ':' + session.revision}
    account={account} favoriteTrackIds={account ? favoriteTrackIds : []} refreshAccount={refreshAccount} />
}

function AccountSearch({ account, favoriteTrackIds, refreshAccount }: {
  account?: AccountContext
  favoriteTrackIds: string[]
  refreshAccount: () => Promise<void>
}) {
  const accountId = account?.accountId
  const revision = account?.revision
  const containerRef = useRef<HTMLDivElement>(null)
  const favoritePending = useRef<string | null>(null)
  const { playTrackFromQueue } = usePlayerActions()
  const [keyword, setKeyword] = useState('')
  const [outcome, setOutcome] = useState<{ query: string; results: Track[]; error: string | null } | null>(null)
  const [playingTrackId, setPlayingTrackId] = useState<string | null>(null)
  const [favoritingTrackId, setFavoritingTrackId] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [isPanelOpen, setIsPanelOpen] = useState(false)
  const query = keyword.trim()
  const completed = query && outcome?.query === query ? outcome : null
  const results = completed?.results ?? []
  const errorMessage = actionError ?? (query && !account ? '请先绑定、选择或重新授权音乐账号。' : completed?.error)
  const hasPanelContent = !!query && (results.length > 0 || Boolean(errorMessage))
  const isSearching = Boolean(query && account && !completed)

  useEffect(() => {
    function handlePointerDown(event: PointerEvent) {
      if (!containerRef.current?.contains(event.target as Node)) setIsPanelOpen(false)
    }
    window.addEventListener('pointerdown', handlePointerDown)
    return () => window.removeEventListener('pointerdown', handlePointerDown)
  }, [])

  useEffect(() => {
    if (!query || !accountId || revision === undefined) return
    const controller = new AbortController()
    const timer = window.setTimeout(async () => {
      try {
        const { items } = await requestJson<SearchResult>('/music/search?' + new URLSearchParams({ q: query }), {
          account: { accountId, revision }, signal: controller.signal,
        })
        if (!controller.signal.aborted) setOutcome({ query, results: items, error: items.length ? null : '没有找到相关歌曲。' })
      } catch (error) {
        if (!controller.signal.aborted) setOutcome({
          query, results: [], error: getErrorMessage(error, '搜索失败，请稍后重试。'),
        })
      }
    }, SEARCH_DEBOUNCE_DELAY)
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [query, accountId, revision])

  async function handleFavoriteTrack(track: Track) {
    if (favoritePending.current) return
    favoritePending.current = track.id
    setFavoritingTrackId(track.id)
    setActionError(null)
    try {
      await saveTrackFavorite(account, track, !favoriteTrackIds.includes(track.id))
      await refreshAccount()
    } catch (error) {
      setActionError(getErrorMessage(error, '收藏失败，请先在收藏页同步远程歌单后再试。'))
      setIsPanelOpen(true)
    } finally {
      favoritePending.current = null
      setFavoritingTrackId(null)
    }
  }

  async function handlePlayTrack(track: Track) {
    setActionError(null)
    try {
      await playTrackFromQueue({ track, queue: [track], onResolvingChange: setPlayingTrackId })
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return
      setActionError(getErrorMessage(error, '播放失败，可能是版权限制或登录态失效。'))
      setIsPanelOpen(true)
    }
  }

  return (
    <div ref={containerRef} className="app-region-no-drag relative">
      <div className="flex h-10 w-50 items-center gap-3 rounded-app-pill border border-app-border bg-app-panel px-4 text-app-muted shadow-app-panel backdrop-blur-app-panel transition-all duration-300 ease-out focus-within:w-60 focus-within:border-app-border-strong focus-within:bg-app-panel-strong">
        {isSearching ? <Loader2 className="size-5 shrink-0 animate-spin" /> : <Search className="size-5 shrink-0" />}
        <input
          className="min-w-0 flex-1 bg-transparent text-sm text-app-text outline-none placeholder:text-app-muted"
          placeholder="搜索音乐..."
          type="search"
          value={keyword}
          aria-label="搜索音乐"
          onChange={(event) => { setKeyword(event.target.value); setIsPanelOpen(true); setActionError(null) }}
          onFocus={() => {
            if (keyword.trim() && hasPanelContent) {
              setIsPanelOpen(true)
            }
          }}
        />
      </div>

      {isPanelOpen && hasPanelContent ? (
        <div className="absolute right-0 top-12 z-50 w-[430px] max-w-[calc(100vw-3rem)] overflow-hidden rounded-app-2xl border border-app-border bg-app-panel-strong shadow-app-panel backdrop-blur-app-panel">
          {errorMessage ? <p className="px-4 pt-4 text-sm text-app-muted">{errorMessage}</p> : null}
          {!account ? <div className="px-4"><MusicAccountNotice compact /></div> : null}

          {results.length > 0 ? (
            <div className="scrollbar-none max-h-[420px] overflow-y-auto p-2">
              {results.map((track) => {
                const isFavorite = favoriteTrackIds.includes(track.id)

                return (
                  <SearchResultRow
                    key={track.id}
                    isFavorite={isFavorite}
                    isFavoriting={favoritingTrackId === track.id}
                    isResolving={playingTrackId === track.id}
                    track={track}
                    onFavorite={() => void handleFavoriteTrack(track)}
                    onPlay={() => void handlePlayTrack(track)}
                  />
                )
              })}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

interface SearchResultRowProps {
  track: Track
  isFavorite: boolean
  isFavoriting: boolean
  isResolving: boolean
  onFavorite: () => void
  onPlay: () => void
}

// SearchResultRow 展示单条搜索结果，并提供直接播放和收藏入口。
function SearchResultRow({ track, isFavorite, isFavoriting, isResolving, onFavorite, onPlay }: SearchResultRowProps) {
  return (
    <div className="flex items-center gap-3 rounded-app-xl px-3 py-3 transition hover:bg-app-panel">
      <div className="flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-app-md bg-app-panel text-app-muted">
        {track.coverUrl ? <CachedImage src={track.coverUrl} alt="" imageSize={96} className="size-full object-cover" /> : <Search className="size-5" />}
      </div>

      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-app-text">{track.title}</p>
        <p className="mt-1 truncate text-xs text-app-muted">
          {track.artists.join(' / ')} - {track.album}
        </p>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        <Button
          type="button"
          size="sm"
          className="rounded-app-pill"
          aria-label="播放歌曲"
          disabled={isResolving}
          onClick={onPlay}
        >
          {isResolving ? <Loader2 className="size-3.5 animate-spin" /> : <Play className="size-3.5 fill-current" />}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={isFavorite ? '取消收藏' : '收藏歌曲'}
          className={cn(
            'rounded-app-pill text-app-muted hover:text-app-text',
            isFavorite && 'text-app-accent hover:text-app-accent',
          )}
          disabled={isFavoriting}
          onClick={onFavorite}
        >
          {isFavoriting ? <Loader2 className="size-3.5 animate-spin" /> : <Heart className={cn('size-3.5', isFavorite && 'fill-current')} />}
        </Button>
      </div>
    </div>
  )
}
