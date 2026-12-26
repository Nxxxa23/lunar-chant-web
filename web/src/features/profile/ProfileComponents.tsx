import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Crop, ImagePlus, Link2, Search, UserRound } from 'lucide-react'
import Link from 'next/link'
import { MUSIC_ACCOUNTS_PATH } from '@/app/navigation'
import { Button } from '@/shared/ui/button'
import { CachedImage } from '@/shared/ui/CachedImage'
import { TrackListRow } from '@/shared/ui/TrackListRow'
import type { Track as PlaybackTrack } from '@/shared/contracts'
import type { Track } from '@/shared/types'
import { avatarFormats } from './AvatarEditor'
import { buildMonthLabels, chunkWeeks, getHeatmapColor, HEATMAP_COLORS, type HeatmapDay } from './profileStats'

const WEEKDAY_LABELS = ['Mon', '', 'Wed', '', 'Fri', '', '']

interface ProfileIdentityCardProps {
  onRecrop?: () => void
  displayAvatarUrl: string | null
  nickname: string
  errorMessage: string | null
  onAvatarChange: (file: File) => void
  onNicknameChange: (nickname: string) => void
  onNicknameSave: () => void
}

export function ProfileIdentityCard({
  onRecrop,
  displayAvatarUrl,
  nickname,
  errorMessage,
  onAvatarChange,
  onNicknameChange,
  onNicknameSave,
}: ProfileIdentityCardProps) {
  const picker = useRef<HTMLInputElement>(null)
  return (
    <aside className="flex min-w-0 flex-col items-center gap-4 text-center">
      <div className="relative">
        <div className="flex size-44 items-center justify-center overflow-hidden rounded-full border border-app-border bg-app-panel shadow-app-cover">
          {displayAvatarUrl ? (
            <CachedImage alt="个人头像" className="size-full object-cover" imageSize={192} src={displayAvatarUrl} />
          ) : (
            <UserRound className="size-20 text-app-muted" />
          )}
        </div>
      </div>

      <div className="min-w-0 max-w-full">
        <input
          className="h-12 w-full rounded-app-xl border border-transparent bg-transparent text-center text-3xl font-semibold tracking-[-0.05em] text-app-text outline-none transition placeholder:text-app-muted focus:border-app-border focus:bg-app-panel/60"
          maxLength={24} title={nickname}
          aria-label="显示昵称" placeholder="输入昵称"
          value={nickname}
          onChange={(event) => onNicknameChange(event.target.value)}
          onBlur={onNicknameSave}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.currentTarget.blur()
          }}
        />
      </div>

      <div className="flex flex-wrap justify-center gap-2">
        <Button variant="ghost" className="rounded-app-pill px-3" onClick={() => picker.current?.click()}>
          <ImagePlus />更换头像
        </Button>
        <input ref={picker} aria-label="更换头像" accept={avatarFormats} hidden type="file" onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) onAvatarChange(file)
        }} />
        {onRecrop ? <Button variant="ghost" className="rounded-app-pill px-3" onClick={onRecrop}><Crop />重新裁剪</Button> : null}
        <Button asChild variant="ghost" className="rounded-app-pill">
          <Link href={MUSIC_ACCOUNTS_PATH}>
            <Link2 className="size-4" />
            管理绑定
          </Link>
        </Button>
      </div>
      {errorMessage ? <p role="alert" className="text-sm text-app-text">{errorMessage}</p> : null}
    </aside>
  )
}

export function ProfileMetric({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-xs text-app-muted">{label}</p>
      <p className="mt-2 break-words text-lg font-semibold text-app-text">{value}</p>
    </div>
  )
}

export function ListeningHeatmap({ days }: { days: HeatmapDay[] }) {
  const timeline = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const element = timeline.current
    if (!element || !days.length) return
    const showToday = () => { element.scrollLeft = element.scrollWidth }
    showToday()
    const observer = new ResizeObserver(showToday)
    observer.observe(element)
    return () => observer.disconnect()
  }, [days.length])
  const weeks = chunkWeeks(days)
  const monthLabels = buildMonthLabels(weeks)

  return (
    <section className="min-w-0 py-5 sm:px-5">
      <div className="mb-5 flex items-start justify-between gap-4">
        <div>
          <p className="text-xs uppercase tracking-[0.28em] text-app-muted">Listening Activity</p>
          <h2 className="mt-2 text-2xl font-semibold tracking-[-0.04em] text-app-text">听歌频率</h2>
        </div>
        <p className="text-xs text-app-muted">最近一年</p>
      </div>

      <div ref={timeline} tabIndex={0} aria-label="每日有效播放次数" className="max-w-full overflow-x-auto pb-1">
        <div className="w-max min-w-full">
          <div className="mb-2 ml-8 grid auto-cols-[12px] grid-flow-col gap-1 text-xs text-app-muted">
            {monthLabels.map((month, index) => (
              <span key={`${month || 'empty'}-${index}`} className="h-4 overflow-visible whitespace-nowrap">
                {month}
              </span>
            ))}
          </div>
          <div className="flex gap-2">
            <div className="grid grid-rows-7 gap-1 pt-[1px] text-[10px] text-app-muted">
              {WEEKDAY_LABELS.map((label, index) => (
                <span key={`${label}-${index}`} className="h-3 leading-3">
                  {label}
                </span>
              ))}
            </div>
            <div className="grid auto-cols-[12px] grid-flow-col grid-rows-7 gap-1">
              {weeks.flatMap((week, weekIndex) =>
                week.map((day, dayIndex) => (
                  <span
                    key={`${weekIndex}-${dayIndex}-${day.dateKey}`}
                    className="size-3 rounded-[3px] ring-1 ring-black/5"
                    style={{ backgroundColor: getHeatmapColor(day.count) }}
                    title={day.dateKey ? `${day.dateKey}: ${day.count} 次` : undefined}
                  />
                )),
              )}
            </div>
          </div>
          <div className="mt-4 flex items-center justify-end gap-2 text-xs text-app-muted">
            <span>Less</span>
            {[0, 1, 2, 3, 4].map((level) => (
              <span key={level} className="size-3 rounded-[3px] ring-1 ring-black/5" style={{ backgroundColor: HEATMAP_COLORS[level] }} />
            ))}
            <span>More</span>
          </div>
        </div>
      </div>
    </section>
  )
}

interface ProfileTrackListProps {
  currentTrackId?: string
  queueIndex?: number
  emptyText: string
  query: string
  resolving: string | null
  title: string
  tracks: Array<{ key: string; index: number; meta: string; sourceName?: string; viewTrack: Track; track: PlaybackTrack }>
  onPlay: (index: number) => void
  onQueryChange: (query: string) => void
  controls?: ReactNode
  loading: boolean
  failed: boolean
  hasMore?: boolean
  loadMore?: () => void
  loadingMore?: boolean
}

export function ProfileTrackList({
  currentTrackId, queueIndex, emptyText, query, resolving, title, tracks, onPlay, onQueryChange,
  controls, loading, failed, hasMore, loadMore, loadingMore,
}: ProfileTrackListProps) {
  const [limit, setLimit] = useState(50)
  const moreLocal = limit < tracks.length
  return (
    <section aria-label={title} className="min-w-0">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-xl font-semibold text-app-text">{title}</h3>
        {controls}
        <label className="flex h-10 w-full min-w-0 items-center gap-2 rounded-app-pill border border-app-border bg-app-panel px-4 text-app-muted backdrop-blur-app-panel focus-within:border-app-border-strong sm:w-48">
          <Search className="size-4 shrink-0" />
          <input
            className="min-w-0 flex-1 bg-transparent text-sm text-app-text outline-none placeholder:text-app-muted"
            placeholder="筛选歌曲"
            aria-label={'筛选' + title}
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
          />
        </label>
      </div>
      {loading ? <p className="py-10 text-center text-sm text-app-muted" role="status">正在加载…</p> :
        tracks.length ? (
          <div className="space-y-2">
            {tracks.slice(0, limit).map(({ key, index, sourceName, meta, viewTrack, track }) => (
              <TrackListRow key={key} active={currentTrackId === track.id && (queueIndex === undefined || queueIndex === index)}
                artistClassName="profile-track-artist" isResolving={resolving === key}
                track={viewTrack} siteTrack={track} metadata={meta} sourceName={sourceName}
                onPlay={() => onPlay(index)} />
            ))}
          </div>
        ) : !failed && (
          <p className="flex min-h-40 items-center justify-center px-6 text-center text-sm text-app-muted">
            {query.trim() ? '当前列表没有匹配的歌曲。' : emptyText}
          </p>
        )}
      {(moreLocal || hasMore) && <Button variant="subtle" className="mx-auto mt-4 flex rounded-app-pill"
        onClick={() => {
          setLimit(limit + 50)
          if (!moreLocal) loadMore?.()
        }} disabled={loading || loadingMore}>{loadingMore ? '加载中…' : '加载更多'}</Button>}
    </section>
  )
}
