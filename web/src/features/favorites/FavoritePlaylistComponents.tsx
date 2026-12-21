import { useMemo, useState } from 'react'
import { Music2, Search, Trash2, X } from 'lucide-react'
import { matchTrackKeyword } from '@/shared/lib/trackUtils'
import { cn } from '@/shared/lib/utils'
import { Button } from '@/shared/ui/button'
import { CachedImage } from '@/shared/ui/CachedImage'
import { MediaCard } from '@/shared/ui/MediaCard'
import type { Playlist, Track } from '@/shared/types'

export type PlaylistDialogMode = 'create' | 'add'
export const PLAYLIST_TRACK_BATCH_SIZE = 120

export function PlaylistTrackPickerDialog({
  mode,
  newTitle,
  selectedTrackIds,
  tracks,
  isSubmitting,
  errorMessage,
  onClose,
  onConfirm,
  onTitleChange,
  onTrackToggle,
}: {
  mode: PlaylistDialogMode
  newTitle: string
  selectedTrackIds: string[]
  tracks: Track[]
  isSubmitting: boolean
  errorMessage: string | null
  onClose: () => void
  onConfirm: () => void
  onTitleChange: (value: string) => void
  onTrackToggle: (trackId: string) => void
}) {
  const [query, setQuery] = useState('')
  const filteredTracks = useMemo(() => tracks.filter((track) => matchTrackKeyword(track, query)), [query, tracks])
  const [visibleTrackCount, setVisibleTrackCount] = useState(PLAYLIST_TRACK_BATCH_SIZE)
  const selectedTrackIdSet = useMemo(() => new Set(selectedTrackIds), [selectedTrackIds])
  const visibleTracks = filteredTracks.slice(0, visibleTrackCount)
  const hasMoreTracks = visibleTrackCount < filteredTracks.length

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-app-modal-backdrop backdrop-blur-sm">
      <section role="dialog" aria-modal="true" aria-labelledby="playlist-dialog-title" aria-busy={isSubmitting} className="w-full max-w-2xl rounded-app-3xl border border-app-border bg-app-panel-strong p-6 text-app-text shadow-app-cover backdrop-blur-app-panel">
        <div className="mb-5 flex items-center justify-between">
          <div>
            <h3 id="playlist-dialog-title" className="text-2xl font-semibold">{mode === 'create' ? '新建歌单' : '添加歌曲'}</h3>
            <p className="mt-1 text-sm text-app-muted">已选择 {selectedTrackIds.length} 首</p>
          </div>
          <Button type="button" variant="ghost" size="icon" aria-label="关闭" disabled={isSubmitting} onClick={onClose}>
            <X />
          </Button>
        </div>

        {mode === 'create' ? (
          <input
            className="mb-4 w-full rounded-app-xl border border-app-border bg-app-panel px-4 py-3 text-sm text-app-text outline-none placeholder:text-app-muted focus:border-app-border-strong"
            placeholder="歌单标题"
            value={newTitle}
            maxLength={510}
            disabled={isSubmitting}
            onChange={(event) => onTitleChange(event.target.value)}
          />
        ) : null}

        <label className="mb-4 flex h-11 items-center gap-3 rounded-app-pill border border-app-border bg-app-panel px-4 text-app-muted focus-within:border-app-border-strong">
          <Search className="size-4 shrink-0" />
          <input
            className="min-w-0 flex-1 bg-transparent text-sm text-app-text outline-none placeholder:text-app-muted"
            placeholder="搜索歌曲"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              setVisibleTrackCount(PLAYLIST_TRACK_BATCH_SIZE)
            }}
          />
        </label>

        <div className="scrollbar-hide max-h-80 space-y-2 overflow-y-auto px-1 py-2 pr-1">
          {visibleTracks.map((track) => (
            <button
              key={track.id}
              type="button"
              aria-pressed={selectedTrackIdSet.has(track.id)}
              disabled={isSubmitting}
              className={cn(
                'grid w-full grid-cols-[44px_1fr_auto] items-center gap-3 rounded-app-xl px-3 py-2 text-left transition hover:bg-app-panel-strong',
                selectedTrackIdSet.has(track.id) && 'bg-app-panel-strong ring-1 ring-app-border-strong shadow-app-panel',
              )}
              onClick={() => onTrackToggle(track.id)}
            >
              <span className="flex size-11 items-center justify-center overflow-hidden rounded-app-lg bg-app-panel">
                {track.coverUrl ? <CachedImage src={track.coverUrl} alt="" imageSize={96} className="size-full object-cover" /> : <Music2 className="size-5" />}
              </span>
              <span className="min-w-0">
                <span className="block truncate bg-transparent font-medium">{track.title}</span>
                <span className="playlist-track-artist block truncate bg-transparent text-xs text-app-muted">{track.artist}</span>
              </span>
              <span
                className={cn(
                  'size-3 rounded-full border border-app-border-strong',
                  selectedTrackIdSet.has(track.id) && 'border-app-bg bg-app-bg',
                )}
              />
            </button>
          ))}
          {hasMoreTracks ? (
            <Button
              type="button"
              variant="ghost"
              className="mx-auto flex rounded-app-pill border border-app-border bg-app-panel px-5"
              onClick={() => setVisibleTrackCount((count) => count + PLAYLIST_TRACK_BATCH_SIZE)}
            >
              加载
            </Button>
          ) : null}
        </div>

        {errorMessage ? <p role="alert" className="mt-4 rounded-app-xl border border-app-danger-border bg-app-danger-soft px-4 py-3 text-sm">{errorMessage}</p> : null}

        <Button
          type="button"
          className="mt-6 w-full !bg-control-solid-bg !text-control-solid-text shadow-app-panel hover:!bg-control-solid-bg-hover [&_svg]:!stroke-current [&_svg]:!text-current"
          onClick={onConfirm}
          disabled={isSubmitting}
        >
          {isSubmitting ? '提交中' : mode === 'create' ? '创建歌单' : '添加到歌单'}
        </Button>
      </section>
    </div>
  )
}

export function PlaylistCard({ playlist, fallbackCoverUrl, onOpen, onDelete, deleteDisabled }: {
  playlist: Playlist
  fallbackCoverUrl?: string | null
  onOpen: () => void
  onDelete?: () => void
  deleteDisabled: boolean
}) {
  const coverUrl = playlist.coverUrl ?? fallbackCoverUrl

  return (
    <MediaCard className="h-[260px] w-[220px] hover:-translate-y-1 hover:brightness-105" coverUrl={coverUrl}>
      <button type="button" className="absolute inset-0 text-left" onClick={onOpen}>
        <div className="absolute bottom-5 left-5 right-5">
          <h3 className="truncate text-2xl font-semibold text-white">{playlist.title}</h3>
          <p className="mt-1 text-sm text-white/70">{playlist.trackIds.length} 首歌曲</p>
        </div>
      </button>
      {onDelete ? (
        <Button type="button" variant="danger" size="icon" className="absolute right-3 top-3" aria-label="删除歌单" disabled={deleteDisabled} onClick={onDelete}>
          <Trash2 />
        </Button>
      ) : null}
    </MediaCard>
  )
}
