import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Heart, ListMusic, Search, Trash2 } from 'lucide-react'
import { usePlayerActions } from '@/features/player/usePlayerActions'
import { usePlayerStore } from '@/features/player/playerStore'
import type { Playlist, Track } from '@/shared/contracts'
import { toViewTrack } from '@/shared/lib/trackContract'
import { matchTrackKeyword } from '@/shared/lib/trackUtils'
import { TrackListRow } from '@/shared/ui/TrackListRow'

export function TrackFilter({ value, change }: { value: string; change: (value: string) => void }) {
  return (
    <label className="flex h-10 w-full min-w-0 items-center gap-2 rounded-app-pill border border-app-border bg-app-panel px-4 text-app-muted backdrop-blur-app-panel focus-within:border-app-border-strong sm:w-60">
      <Search className="size-4 shrink-0" />
      <input type="search" aria-label="筛选歌曲" className="min-w-0 flex-1 bg-transparent text-sm text-app-text outline-none placeholder:text-app-muted"
        placeholder="筛选歌曲" value={value} onChange={(event) => change(event.target.value)} />
    </label>
  )
}

// 每行由44px封面、上下各12px内边距和8px行距组成。保留完整滚动高度，恢复位置时无需依次加载前面的歌曲。
const stride = 76
function useVisibleRows(length: number) {
  const ref = useRef<HTMLDivElement>(null)
  const [range, setRange] = useState([0, 36])
  useLayoutEffect(() => {
    const list = ref.current
    const main = list?.closest('main')
    if (!main || !list) return
    function measure() {
      const offset = main!.getBoundingClientRect().top - list!.getBoundingClientRect().top
      const start = Math.max(0, Math.floor(offset / stride) - 10)
      const end = start + Math.ceil(main!.clientHeight / stride) + 21
      setRange((previous) => previous[0] === start && end === previous[1] ? previous : [start, end])
    }
    const observer = new ResizeObserver(measure)
    observer.observe(main)
    observer.observe(list)
    main.addEventListener('scroll', measure, { passive: true })
    return () => {
      observer.disconnect()
      main.removeEventListener('scroll', measure)
    }
  }, [length])
  return { ref, start: Math.min(range[0], Math.max(0, length - 36)), end: range[1] }
}

export function SiteTrackList({ tracks, query, members, remove, busy, emptyText }: {
  emptyText?: string
  tracks: Track[]
  query: string
  members?: Playlist['members']
  remove?: (id: string) => void
  busy?: boolean
}) {
  const { playTrackFromQueue } = usePlayerActions()
  const [resolving, setResolving] = useState<string | null>(null)
  const currentTrackId = usePlayerStore((state) => state.currentTrack?.id)
  const queueIndex = usePlayerStore((state) => state.queueIndex)
  const rows = useMemo(() => tracks.map((track, index) => ({
    track, index, view: toViewTrack(track), key: members?.[index]?.memberId ?? track.id,
  })), [tracks, members])
  const filtered = useMemo(() => query.trim() ? rows.filter(({ view }) => matchTrackKeyword(view, query)) : rows, [rows, query])
  const { ref, start, end } = useVisibleRows(filtered.length)
  const EmptyIcon = members ? ListMusic : Heart
  if (!filtered.length) return (
    <div role="status" className="flex min-h-64 flex-col items-center justify-center gap-4 text-center text-sm text-app-muted">
      <EmptyIcon className="size-8" />
      {query.trim() ? '没有匹配的歌曲，换个关键词试试。' : members ? '这张歌单还没有歌曲。' : emptyText ?? '还没有喜欢的歌曲。'}
    </div>
  )
  return (
    <div ref={ref} style={{ height: filtered.length * stride, paddingTop: start * stride }}
      className="mt-5 shrink-0 space-y-2 rounded-app-xl">
      {filtered.slice(start, end).map(({ track, view, key, index }) => (
        <TrackListRow key={key} track={view} siteTrack={track}
          active={currentTrackId === track.id && (!members || index === queueIndex)}
          artistClassName={members ? 'playlist-track-artist' : 'music-track-artist'}
          isResolving={resolving === key}
          onPlay={() => void playTrackFromQueue({
            track, queue: tracks, index, onResolvingChange: (id) => setResolving(id ? key : null),
          }).catch(() => {})}
          rightActions={remove ? [{
            ariaLabel: '移出歌单', disabled: busy, icon: Trash2, key: 'remove', onClick: () => remove(key),
          }] : []} />
      ))}
    </div>
  )
}
