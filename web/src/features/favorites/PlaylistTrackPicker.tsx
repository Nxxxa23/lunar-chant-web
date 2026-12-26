import { useId, useMemo, useState } from 'react'
import { Check, ChevronRight, Heart, ListMusic, Minus, Music2 } from 'lucide-react'
import type { Playlist, Track } from '@/shared/contracts'
import { getMusicProviderLabel } from '@/shared/lib/musicProvider'
import { toViewTrack } from '@/shared/lib/trackContract'
import { matchTrackKeyword } from '@/shared/lib/trackUtils'
import { cn } from '@/shared/lib/utils'
import { Button } from '@/shared/ui/button'
import { CachedImage } from '@/shared/ui/CachedImage'
import styles from './PlaylistTrackPicker.module.css'
import { TrackFilter } from './SiteTrackList'

const pageSize = 40
const favoritesId = 'favorites'

function uniqueTracks(tracks: Track[]) {
  return [...new Map(tracks.map((track) => [track.id, track])).values()]
}

function PickerCheckbox({ label, checked, mixed, disabled, onChange }: {
  label: string
  checked: boolean
  mixed?: boolean
  disabled: boolean
  onChange: () => void
}) {
  return (
    <span className="relative grid size-11 shrink-0 place-items-center">
      <input type="checkbox" aria-label={label} checked={checked} disabled={disabled} onChange={onChange}
        ref={(input) => { if (input) input.indeterminate = Boolean(mixed) }}
        className="peer absolute inset-0 z-10 size-full cursor-pointer opacity-0 disabled:cursor-default forced-colors:static forced-colors:size-5 forced-colors:opacity-100" />
      <span aria-hidden="true" className="grid size-5 place-items-center rounded-[5px] border border-app-muted/70 bg-app-panel motion-safe:transition-colors peer-hover:border-app-text peer-checked:border-app-accent peer-checked:bg-app-accent-soft peer-indeterminate:border-app-accent peer-indeterminate:bg-app-accent-soft peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-app-accent peer-disabled:opacity-50 forced-colors:hidden">
        <Check data-visible={checked} className={cn(styles.mark, 'size-3.5 stroke-[2.5]')} />
        <Minus data-visible={Boolean(mixed)} className={cn(styles.mark, 'size-3.5 stroke-[2.5]')} />
      </span>
    </span>
  )
}

export function PlaylistTrackPicker({ favorites, playlists, selected, disabled, onToggle }: {
  favorites: Track[]
  playlists: Playlist[]
  selected: ReadonlyMap<string, Track>
  disabled: boolean
  onToggle: (tracks: Track[], checked: boolean) => void
}) {
  const listId = useId()
  const [query, setQuery] = useState('')
  const [opened, setOpened] = useState<string | null>()
  const [limit, setLimit] = useState(pageSize)
  const [closing, setClosing] = useState<{ id: string; limit: number }>()
  const sources = useMemo(() => [
    { id: favoritesId, title: '本站喜欢的歌曲', cover: null, tracks: uniqueTracks(favorites) },
    ...playlists.map((playlist) => ({
      id: playlist.id,
      title: playlist.title,
      cover: playlist.coverUrl || playlist.members[0]?.track.coverUrl,
      tracks: uniqueTracks(playlist.members.map(({ track }) => track)),
    })),
  ], [favorites, playlists])
  const searching = Boolean(query.trim())
  const visible = useMemo(() => searching ? sources.map((source) => ({
    ...source,
    matches: source.tracks.filter((track) => matchTrackKeyword(toViewTrack(track), query)),
  })).filter(({ matches }) => matches.length > 0) : sources.map((source) => ({ ...source, matches: source.tracks })), [sources, query, searching])
  const available = sources.filter(({ tracks }) => tracks.length > 0)
  const openId = opened === undefined ? (searching ? visible[0]?.id : available.length === 1 ? available[0].id : null) : opened

  function toggleSource(id: string) {
    const animate = window.matchMedia('(prefers-reduced-motion: no-preference)').matches
    setClosing(openId && animate ? { id: openId, limit } : undefined)
    setOpened(openId === id ? null : id)
    setLimit(pageSize)
  }

  function filter(value: string) {
    setQuery(value)
    setOpened(undefined)
    setClosing(undefined)
    setLimit(pageSize)
  }

  if (!available.length) return <p className="mt-4 text-sm text-app-muted">可以从搜索结果或推荐页将歌曲加入歌单。</p>

  return (
    <div className="mt-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-sm font-medium">歌曲来源</h4>
        <TrackFilter value={query} change={filter} />
      </div>
      {searching && visible.length > 0 && <p className="text-xs text-app-muted">勾选来源会选择整组歌曲</p>}
      {visible.length === 0 ? <p className="py-8 text-center text-sm text-app-muted">没有匹配的歌曲，换个关键词试试。</p> : (
        <div className="max-h-[min(50dvh,27rem)] space-y-1.5 overflow-y-auto overscroll-contain p-1 -m-1">
          {visible.map((source) => {
            const open = source.id === openId
            const count = source.tracks.length
            const picked = source.tracks.reduce((total, track) => total + Number(selected.has(track.id)), 0)
            const checked = count > 0 && picked === count
            const panelId = listId + '-' + source.id
            const CoverIcon = source.id === favoritesId ? Heart : ListMusic
            const rowLimit = open ? limit : closing?.id === source.id ? closing.limit : 0
            return (
              <div key={source.id} className={cn('rounded-app-md border bg-app-panel/60 motion-safe:transition-colors', open ? 'border-app-border' : 'border-transparent')}>
                <div className="flex items-center gap-1 pr-1">
                  <button type="button" aria-expanded={open} aria-controls={panelId} disabled={disabled || !count}
                    className="flex min-h-14 min-w-0 flex-1 items-center gap-2.5 rounded-app-md px-2.5 py-1.5 text-left enabled:hover:bg-app-panel enabled:cursor-pointer focus-visible:-outline-offset-2"
                    onClick={() => toggleSource(source.id)}>
                    <ChevronRight aria-hidden="true" className={cn('size-4 shrink-0 text-app-muted motion-safe:transition-transform motion-safe:duration-200', open && 'rotate-90', !count && 'invisible')} />
                    <span className="relative grid size-10 shrink-0 place-items-center overflow-hidden rounded-app-xs bg-app-accent-soft">
                      <CoverIcon aria-hidden="true" className="size-[18px]" />
                      {source.cover && <CachedImage src={source.cover} alt="" imageSize={96} className="absolute inset-0 size-full object-cover" />}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span title={source.title} className="block truncate text-sm font-medium">{source.title}</span>
                      <span className="block truncate text-xs tabular-nums text-app-muted">
                        {searching && source.matches.length !== count ? source.matches.length + ' 首匹配 · 共 ' : ''}{count} 首
                      </span>
                    </span>
                  </button>
                  <PickerCheckbox label={'全选「' + source.title + '」'} disabled={disabled || !count}
                    checked={checked} mixed={picked > 0 && !checked} onChange={() => onToggle(source.tracks, !checked)} />
                </div>
                <div id={panelId} data-open={open} inert={!open} className={styles.panel}
                  onTransitionEnd={(event) => {
                    if (!open && event.target === event.currentTarget && event.propertyName === 'grid-template-rows') {
                      setClosing((current) => current?.id === source.id ? undefined : current)
                    }
                  }}>
                  <div className="min-h-0 overflow-hidden">
                    {!!rowLimit && <div className="ml-9 mr-1 space-y-1.5 border-t border-app-border pt-2 pb-2.5 sm:ml-11">
                      {source.matches.slice(0, rowLimit).map((track) => {
                        const trackChecked = selected.has(track.id)
                        return (
                          <label key={track.id} data-selected={trackChecked}
                            className="flex min-w-0 items-center gap-3 rounded-app-sm py-2 pl-2.5 motion-safe:transition-colors hover:bg-app-panel data-[selected=true]:bg-app-accent-soft has-enabled:cursor-pointer">
                            <span className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-app-xs bg-app-panel text-app-muted">
                              {track.coverUrl ? <CachedImage src={track.coverUrl} alt="" imageSize={96} className="size-full object-cover" /> : <Music2 aria-hidden="true" className="size-[18px]" />}
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-sm font-medium">{track.title}</span>
                              <span className="mt-0.5 block truncate text-xs text-app-muted">{[getMusicProviderLabel(track.provider), track.artists.join(' / ')].filter(Boolean).join(' · ')}</span>
                            </span>
                            <PickerCheckbox label={track.title} checked={trackChecked} disabled={disabled} onChange={() => onToggle([track], !trackChecked)} />
                          </label>
                        )
                      })}
                      {source.matches.length > rowLimit && <Button variant="ghost" className="w-full" onClick={() => setLimit(limit + pageSize)}>加载更多</Button>}
                    </div>}
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
