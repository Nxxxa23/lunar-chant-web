'use client'

import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, Plus, RefreshCw, Search, Trash2 } from 'lucide-react'
import { isCurrentAccount, useAccountState } from '@/features/auth/useAccountState'
import { usePlayerActions } from '@/features/player/usePlayerActions'
import { usePlayerStore } from '@/features/player/playerStore'
import { ApiError } from '@/shared/api/browser'
import type { AccountContext, AccountSummary, Playlist, Track } from '@/shared/contracts'
import { getErrorMessage } from '@/shared/lib/error'
import { getMusicProviderLabel } from '@/shared/lib/musicProvider'
import { toViewTrack } from '@/shared/lib/trackContract'
import { matchTrackKeyword } from '@/shared/lib/trackUtils'
import { cn } from '@/shared/lib/utils'
import { Button } from '@/shared/ui/button'
import { MediaCard } from '@/shared/ui/MediaCard'
import { TrackListRow } from '@/shared/ui/TrackListRow'
import {
  PLAYLIST_TRACK_BATCH_SIZE,
  PlaylistCard,
  PlaylistTrackPickerDialog,
  type PlaylistDialogMode,
} from './FavoritePlaylistComponents'
import { toViewPlaylist, upsertPlaylist, type PlaylistData } from './playlistStore'
import {
  createCurrentProviderPlaylist,
  deleteCurrentProviderPlaylist,
  importCurrentProviderPlaylists,
  setCurrentProviderPlaylistTrack,
} from './remotePlaylistApi'

type ScrollMemory = {
  selectedPlaylistId: string | null
  positions: Map<string | null, number>
  visibleCounts: Map<string, number>
}

const scrollMemoryByAccount = new Map<string, ScrollMemory>()
const emptyData: PlaylistData = { playlists: [], library: [] }

export function FavoritesPage() {
  const { session, isHydrated, isSwitching, playlistData } = useAccountState()
  const activeAccount = isHydrated && !isSwitching ? session.activeAccount : null

  return (
    <AccountFavorites
      key={activeAccount ? `${activeAccount.id}:${session.revision}` : 'guest'}
      activeAccount={activeAccount}
      revision={session.revision}
      data={activeAccount ? playlistData ?? emptyData : emptyData}
    />
  )
}

function AccountFavorites({ activeAccount, revision, data }: {
  activeAccount: AccountSummary | null
  revision: number
  data: PlaylistData
}) {
  const { refreshAccount, publishPlaylistChange } = useAccountState()
  const { playlists, library } = data
  const accountId = activeAccount?.id
  const account = accountId ? { accountId, revision } : null
  const providerLabel = getMusicProviderLabel(activeAccount?.provider)
  const canCreate = activeAccount !== null && activeAccount.provider !== 'qq'
  const currentTrackId = usePlayerStore((state) => state.currentTrack?.id)
  const { playTrackFromQueue } = usePlayerActions()
  const pageRootRef = useRef<HTMLElement>(null)
  const [selectedPlaylistId, setSelectedPlaylistId] = useState<string | null>(
    () => accountId ? scrollMemoryByAccount.get(accountId)?.selectedPlaylistId ?? null : null,
  )
  const selectedPlaylist = playlists.find(({ id }) => id === selectedPlaylistId)
  const visiblePlaylistId = selectedPlaylist?.id ?? null
  const [dialogMode, setDialogMode] = useState<PlaylistDialogMode | null>(null)
  const [newTitle, setNewTitle] = useState('')
  const [selectedTrackIds, setSelectedTrackIds] = useState<string[]>([])
  const [playlistQuery, setPlaylistQuery] = useState('')
  const [visibleTrackCount, setVisibleTrackCount] = useState(() =>
    (accountId && visiblePlaylistId && scrollMemoryByAccount.get(accountId)?.visibleCounts.get(visiblePlaylistId)) ||
    PLAYLIST_TRACK_BATCH_SIZE)
  const [resolvingTrackId, setResolvingTrackId] = useState<string | null>(null)
  const [operation, setOperation] = useState<'sync' | 'write' | null>(null)
  const operationPending = useRef(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [syncMessage, setSyncMessage] = useState<string | null>(null)
  const libraryTracks = useMemo(() => library.map((track) => toViewTrack(track)), [library])
  const detailRows = useMemo(() => selectedPlaylist?.members.map(({ track }, index) => ({
    track,
    viewTrack: toViewTrack(track),
    key: `${index}:${track.id}`,
  })) ?? [], [selectedPlaylist])
  const filteredRows = detailRows.filter(({ viewTrack }) => matchTrackKeyword(viewTrack, playlistQuery))
  const selectedPlaylistWritable = !!selectedPlaylist && canEdit(selectedPlaylist)

  useLayoutEffect(() => {
    if (!accountId) return
    const scrollContainer = pageRootRef.current?.closest('main')
    const memory = scrollMemoryByAccount.get(accountId) ?? {
      selectedPlaylistId: null,
      positions: new Map(),
      visibleCounts: new Map(),
    }
    scrollMemoryByAccount.set(accountId, memory)
    memory.selectedPlaylistId = visiblePlaylistId
    if (!scrollContainer) return
    scrollContainer.scrollTop = memory.positions.get(visiblePlaylistId) ?? 0
    const rememberPosition = () => memory.positions.set(visiblePlaylistId, scrollContainer.scrollTop)
    scrollContainer.addEventListener('scroll', rememberPosition)
    return () => scrollContainer.removeEventListener('scroll', rememberPosition)
  }, [accountId, visiblePlaylistId])

  function selectPlaylist(id: string | null) {
    if (id === visiblePlaylistId) return
    const memory = accountId ? scrollMemoryByAccount.get(accountId) : undefined
    const scrollContainer = pageRootRef.current?.closest('main')
    if (scrollContainer) memory?.positions.set(visiblePlaylistId, scrollContainer.scrollTop)
    setSelectedPlaylistId(id)
    setVisibleTrackCount(
      id && !playlistQuery.trim() ? memory?.visibleCounts.get(id) ?? PLAYLIST_TRACK_BATCH_SIZE : PLAYLIST_TRACK_BATCH_SIZE,
    )
  }

  function canEdit(playlist: Playlist) {
    return canCreate && activeAccount?.provider === playlist.provider &&
      activeAccount.providerUserId === playlist.providerOwnerUserId
  }

  function openDialog(mode: PlaylistDialogMode) {
    setErrorMessage(null)
    setSelectedTrackIds([])
    setDialogMode(mode)
  }

  function closeDialog() {
    setDialogMode(null)
    setNewTitle('')
    setSelectedTrackIds([])
  }

  async function refreshAfterWrite(scope: AccountContext) {
    if (!isCurrentAccount(scope)) return
    try {
      await refreshAccount()
    } catch {
      if (isCurrentAccount(scope)) {
        setErrorMessage((current) => [current, '歌单已更新，暂时无法刷新曲库和收藏，请稍后重试。'].filter(Boolean).join(' '))
      }
    }
  }

  async function runOperation(
    kind: 'sync' | 'write',
    fallback: string,
    run: (scope: AccountContext) => Promise<void>,
  ) {
    if (!account || !isCurrentAccount(account) || operationPending.current) return
    operationPending.current = true
    setOperation(kind)
    setErrorMessage(null)
    setSyncMessage(null)
    try {
      await run(account)
    } catch (error) {
      if (isCurrentAccount(account)) {
        setErrorMessage(getErrorMessage(error, fallback))
        if (isAccountError(error)) await refreshAccount().catch(() => {})
      }
    } finally {
      operationPending.current = false
      setOperation(null)
    }
  }

  function handleSyncRemotePlaylists() {
    return runOperation('sync', `同步${providerLabel}歌单失败，请稍后重试。`, async (scope) => {
      const result = await importCurrentProviderPlaylists(scope)
      if (!isCurrentAccount(scope)) return
      publishPlaylistChange(scope, () => result.items, result.favoriteTrackIds)
      if (selectedPlaylist) {
        const restored = result.items.find((playlist) => playlist.id === selectedPlaylist.id ||
          playlist.providerPlaylistId === selectedPlaylist.providerPlaylistId)
        setSelectedPlaylistId((current) => current === selectedPlaylist.id ? restored?.id ?? null : current)
      }
      const trackIds = new Set(result.items.flatMap(({ members }) => members.map(({ track }) => track.id)))
      setSyncMessage(result.items.length
        ? `已同步${providerLabel} ${result.items.length} 个歌单，${trackIds.size} 首歌曲。`
        : `${providerLabel}当前账号没有返回远程歌单。`)
      await refreshAfterWrite(scope)
    })
  }

  function handleConfirmDialog() {
    const selectedIds = new Set(selectedTrackIds)
    const selectedTracks = library.filter(({ id }) => selectedIds.has(id))
    return runOperation('write', '远程歌单操作失败，请稍后重试。', async (scope) => {
      if (dialogMode === 'create' && canCreate) {
        const { playlist, itemResults } = await createCurrentProviderPlaylist(scope, newTitle, selectedTracks)
        if (!isCurrentAccount(scope)) return
        publishPlaylistChange(scope, (current) => upsertPlaylist(current, playlist))
        selectPlaylist(playlist.id)
        const failures = itemResults.filter(({ present }) => !present)
        if (failures.length) {
          setSelectedTrackIds(failures.map(({ trackId }) => trackId))
          setNewTitle('')
          setDialogMode('add')
          const titles = failedTrackTitles(selectedTracks, failures.map(({ trackId }) => trackId))
          const retryHint = failures.some(({ errorCode }) => errorCode === 'PLAYLIST_STATE_UNKNOWN') ? '请先同步歌单再重试。' : ''
          setErrorMessage(`歌单已创建，${failures.length} 首歌曲未能确认添加（${titles}）。${retryHint}`)
        } else {
          closeDialog()
        }
        await refreshAfterWrite(scope)
        return
      }
      if (dialogMode !== 'add' || !selectedPlaylist || !selectedPlaylistWritable) return

      const failures: { id: string; message: string }[] = []
      let added = 0
      for (const track of selectedTracks) {
        if (!isCurrentAccount(scope)) return
        try {
          const { playlist } = await setCurrentProviderPlaylistTrack(scope, selectedPlaylist.id, track, true)
          publishPlaylistChange(scope, (current) => upsertPlaylist(current, playlist))
          added++
        } catch (error) {
          if (isAccountError(error)) throw error
          failures.push({ id: track.id, message: getErrorMessage(error, '远程歌单操作失败，请稍后重试。') })
        }
      }
      if (!isCurrentAccount(scope)) return
      if (failures.length) {
        const failedIds = failures.map(({ id }) => id)
        setSelectedTrackIds(failedIds)
        const titles = failedTrackTitles(selectedTracks, failedIds)
        const reasons = [...new Set(failures.map(({ message }) => message))].join(' ')
        setErrorMessage(`已添加 ${added} 首，${failedIds.length} 首添加失败（${titles}）。${reasons}`)
      } else {
        closeDialog()
      }
      if (added) await refreshAfterWrite(scope)
    })
  }

  function handleDeletePlaylist(playlist: Playlist) {
    if (!canEdit(playlist) || operationPending.current) return
    if (!window.confirm(`确定删除歌单「${playlist.title}」吗？此操作会修改远程账号。`)) return
    return runOperation('write', '删除远程歌单失败，请稍后重试。', async (scope) => {
      await deleteCurrentProviderPlaylist(scope, playlist.id)
      publishPlaylistChange(scope, (current) => current.filter(({ id }) => id !== playlist.id))
      if (isCurrentAccount(scope)) await refreshAfterWrite(scope)
    })
  }

  function handleRemoveTrack(playlist: Playlist, track: Track) {
    if (!canEdit(playlist)) return
    return runOperation('write', '从远程歌单删除歌曲失败，请稍后重试。', async (scope) => {
      const result = await setCurrentProviderPlaylistTrack(scope, playlist.id, track, false)
      publishPlaylistChange(scope, (current) => upsertPlaylist(current, result.playlist))
      await refreshAfterWrite(scope)
    })
  }

  async function handlePlayTrack(track: Track) {
    if (!account || !isCurrentAccount(account) || !selectedPlaylist || resolvingTrackId === track.id) return
    setErrorMessage(null)
    try {
      await playTrackFromQueue({
        track,
        queue: selectedPlaylist.members.map((member) => member.track),
        addTrackToLibrary: false,
        onResolvingChange: setResolvingTrackId,
      })
    } catch (error) {
      if (isCurrentAccount(account) && !(error instanceof DOMException && error.name === 'AbortError')) {
        setErrorMessage(getErrorMessage(error, '播放失败，请稍后重试。'))
      }
    }
  }

  return (
    <section ref={pageRootRef} className="mx-auto flex min-h-full w-full max-w-6xl flex-col justify-start pb-40 pt-10">
      <p className="text-xs uppercase tracking-[0.28em] text-app-muted">LunarChant Playlists</p>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-4">
        <h2 className="text-4xl font-semibold tracking-[-0.04em]">收藏</h2>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="gap-2 rounded-app-pill border border-app-border bg-app-panel px-4 text-app-text hover:bg-app-panel-strong disabled:cursor-not-allowed disabled:opacity-55"
          disabled={!activeAccount || operation !== null}
          onClick={() => void handleSyncRemotePlaylists()}
        >
          <RefreshCw className={cn('size-4', operation === 'sync' && 'animate-spin')} />
          {operation === 'sync' ? '同步中' : `同步${providerLabel}歌单`}
        </Button>
      </div>

      {errorMessage && !dialogMode ? (
        <p role="alert" className="mt-5 rounded-app-xl border border-app-danger-border bg-app-danger-soft px-4 py-3 text-sm text-app-text">
          {errorMessage}
        </p>
      ) : null}
      {syncMessage ? (
        <p role="status" className="mt-5 rounded-app-xl border border-app-border bg-app-panel px-4 py-3 text-sm text-app-text">
          {syncMessage}
        </p>
      ) : null}

      {!selectedPlaylist ? (
        <div className="mt-8 grid grid-cols-[repeat(auto-fill,220px)] gap-20">
          {activeAccount?.provider !== 'qq' ? (
            <MediaCard
              className="group h-[260px] w-[220px] text-app-text hover:-translate-y-1 hover:brightness-105"
              overlayClassName="bg-[linear-gradient(135deg,var(--color-panel-strong),var(--color-bg-soft))]"
            >
              <button type="button" className="absolute inset-0 flex flex-col items-center justify-center" disabled={!canCreate || operation !== null} onClick={() => openDialog('create')}>
                <span className="mb-5 flex size-16 items-center justify-center rounded-app-2xl bg-app-panel transition group-hover:scale-105">
                  <Plus className="size-8" />
                </span>
                <span className="text-2xl font-semibold">新建歌单</span>
                <span className="mt-2 text-sm text-app-muted">填写标题并选择歌曲</span>
              </button>
            </MediaCard>
          ) : null}

          {playlists.map((playlist) => (
            <PlaylistCard
              key={playlist.id}
              playlist={toViewPlaylist(playlist)}
              fallbackCoverUrl={playlist.members.at(0)?.track.coverUrl ?? playlist.members.at(-1)?.track.coverUrl}
              deleteDisabled={operation !== null}
              onDelete={canEdit(playlist) ? () => void handleDeletePlaylist(playlist) : undefined}
              onOpen={() => selectPlaylist(playlist.id)}
            />
          ))}
        </div>
      ) : (
        <div className="mt-8">
          <div className="sticky top-4 z-20 mb-5 flex items-center justify-between gap-4 rounded-app-2xl px-4 py-3 shadow-app-panel border border-app-border">
            <div>
              <Button type="button" variant="ghost" size="sm" className="mb-3 gap-2" onClick={() => selectPlaylist(null)}>
                <ArrowLeft className="size-4" />
                返回歌单
              </Button>
              <h3 className="text-2xl font-semibold">{selectedPlaylist.title}</h3>
              <p className="mt-1 text-sm text-app-muted">{detailRows.length} 首歌曲</p>
            </div>

            <div className="flex items-center gap-3">
              <label className="flex h-10 w-60 shrink-0 items-center gap-2 rounded-app-pill border border-app-border bg-app-panel px-4 text-app-muted backdrop-blur-app-panel focus-within:border-app-border-strong">
                <Search className="size-4 shrink-0" />
                <input
                  className="min-w-0 flex-1 bg-transparent text-sm text-app-text outline-none placeholder:text-app-muted"
                  placeholder="筛选歌曲"
                  value={playlistQuery}
                  onChange={(event) => {
                    setPlaylistQuery(event.target.value)
                    setVisibleTrackCount(PLAYLIST_TRACK_BATCH_SIZE)
                  }}
                />
              </label>
              {selectedPlaylistWritable ? (
                <Button
                  type="button"
                  size="icon"
                  className="!bg-control-solid-bg !text-control-solid-text shadow-app-panel hover:!bg-control-solid-bg-hover [&_svg]:!stroke-current [&_svg]:!text-current"
                  aria-label="添加歌曲"
                  disabled={operation !== null}
                  onClick={() => openDialog('add')}
                >
                  <Plus />
                </Button>
              ) : null}
            </div>
          </div>

          <div className="space-y-2 shadow-app-panel">
            {filteredRows.slice(0, visibleTrackCount).map(({ key, track, viewTrack }) => (
              <TrackListRow
                key={key}
                active={currentTrackId === track.id}
                artistClassName="playlist-track-artist"
                isResolving={resolvingTrackId === track.id}
                track={viewTrack}
                onPlay={() => void handlePlayTrack(track)}
                rightActions={selectedPlaylistWritable ? [{
                  ariaLabel: '删除歌曲',
                  icon: Trash2,
                  key: 'delete',
                  disabled: operation !== null,
                  onClick: () => void handleRemoveTrack(selectedPlaylist, track),
                }] : []}
              />
            ))}
          </div>
          {visibleTrackCount < filteredRows.length ? (
            <Button
              type="button"
              variant="ghost"
              className="mx-auto mt-4 flex rounded-app-pill border border-app-border bg-app-panel px-5"
              onClick={() => {
                const count = visibleTrackCount + PLAYLIST_TRACK_BATCH_SIZE
                if (!playlistQuery.trim() && accountId) {
                  scrollMemoryByAccount.get(accountId)?.visibleCounts.set(selectedPlaylist.id, count)
                }
                setVisibleTrackCount(count)
              }}
            >
              加载
            </Button>
          ) : null}
        </div>
      )}

      {dialogMode ? (
        <PlaylistTrackPickerDialog
          key={dialogMode}
          mode={dialogMode}
          newTitle={newTitle}
          selectedTrackIds={selectedTrackIds}
          tracks={libraryTracks}
          isSubmitting={operation !== null}
          errorMessage={errorMessage}
          onClose={closeDialog}
          onConfirm={() => void handleConfirmDialog()}
          onTitleChange={setNewTitle}
          onTrackToggle={(id) => setSelectedTrackIds((current) =>
            current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
          )}
        />
      ) : null}
    </section>
  )
}

function isAccountError(error: unknown) {
  return error instanceof ApiError && (error.status === 401 || error.code === 'ACCOUNT_CHANGED')
}

function failedTrackTitles(tracks: Track[], ids: string[]) {
  const failed = new Set(ids)
  return tracks.filter(({ id }) => failed.has(id)).map(({ title }) => title).join('、')
}
