import { type ChangeEvent } from 'react'
import { ImagePlus, LogIn, Search, UserRound } from 'lucide-react'
import Link from 'next/link'
import { MUSIC_ACCOUNTS_PATH } from '@/app/navigation'
import { Button } from '@/shared/ui/button'
import { CachedImage } from '@/shared/ui/CachedImage'
import { TrackListRow } from '@/shared/ui/TrackListRow'
import { VipBadge } from '@/shared/ui/VipBadge'
import type { Track as PlaybackTrack } from '@/shared/contracts'
import type { Track } from '@/shared/types'
import { buildMonthLabels, chunkWeeks, getHeatmapColor, HEATMAP_COLORS, type HeatmapDay } from './profileStats'

const WEEKDAY_LABELS = ['Mon', '', 'Wed', '', 'Fri', '', '']

interface ProfileIdentityCardProps {
  canCustomizeAvatar: boolean
  displayAvatarUrl: string | null
  hasVip: boolean
  nickname: string
  errorMessage: string | null
  isUploadingAvatar: boolean
  onAvatarChange: (event: ChangeEvent<HTMLInputElement>) => void
  onNicknameChange: (nickname: string) => void
  onNicknameSave: () => void
}

export function ProfileIdentityCard({
  canCustomizeAvatar,
  displayAvatarUrl,
  hasVip,
  nickname,
  errorMessage,
  isUploadingAvatar,
  onAvatarChange,
  onNicknameChange,
  onNicknameSave,
}: ProfileIdentityCardProps) {
  return (
    <aside className="flex flex-col items-center gap-5 text-center">
      <div className="relative">
        <div className="flex size-44 items-center justify-center overflow-hidden rounded-full border border-app-border bg-app-panel shadow-app-cover">
          {displayAvatarUrl ? (
            <CachedImage alt="个人头像" className="size-full object-cover" imageSize={192} src={displayAvatarUrl} />
          ) : (
            <UserRound className="size-20 text-app-muted" />
          )}
        </div>
        {hasVip ? <VipBadge className="absolute right-3 top-3 size-9 text-base" /> : null}
      </div>

      <div className="min-w-0">
        <input
          className="h-12 w-full rounded-app-xl border border-transparent bg-transparent text-center text-3xl font-semibold tracking-[-0.05em] text-app-text outline-none transition placeholder:text-app-muted focus:border-app-border focus:bg-app-panel/60"
          maxLength={24}
          placeholder="输入昵称"
          value={nickname}
          onChange={(event) => onNicknameChange(event.target.value)}
          onBlur={onNicknameSave}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.currentTarget.blur()
          }}
        />
      </div>

      <div className="flex flex-wrap justify-center gap-2">
        {canCustomizeAvatar ? (
          <Button asChild type="button" variant="ghost" className="rounded-app-pill">
            <label className="cursor-pointer has-disabled:cursor-default has-disabled:opacity-60">
              <ImagePlus className="size-4" />
              {isUploadingAvatar ? '上传中' : '更换头像'}
              <input aria-label="更换头像" accept="image/*" className="hidden" type="file" disabled={isUploadingAvatar} onChange={onAvatarChange} />
            </label>
          </Button>
        ) : null}
        <Button asChild variant="ghost" className="rounded-app-pill">
          <Link href={MUSIC_ACCOUNTS_PATH}>
            <LogIn className="size-4" />
            切换账号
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
      <p className="mt-2 truncate text-lg font-semibold text-app-text">{value}</p>
    </div>
  )
}

export function ListeningHeatmap({ days }: { days: HeatmapDay[] }) {
  const weeks = chunkWeeks(days)
  const monthLabels = buildMonthLabels(weeks)

  return (
    <section className="min-w-0 p-5">
      <div className="mb-5 flex items-start justify-between gap-4">
        <div>
          <p className="text-xs uppercase tracking-[0.28em] text-app-muted">Listening Activity</p>
          <h2 className="mt-2 text-2xl font-semibold tracking-[-0.04em] text-app-text">听歌频率</h2>
        </div>
        <p className="text-xs text-app-muted">最近一年</p>
      </div>

      <div className="max-w-full overflow-x-auto pb-1">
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
  emptyText: string
  query: string
  resolvingTrackId: string | null
  title: string
  tracks: Array<{ meta: string; viewTrack: Track; track: PlaybackTrack }>
  onPlay: (track: PlaybackTrack) => void
  onQueryChange: (query: string) => void
}

export function ProfileTrackList({
  currentTrackId,
  emptyText,
  query,
  resolvingTrackId,
  title,
  tracks,
  onPlay,
  onQueryChange,
}: ProfileTrackListProps) {
  return (
    <section className="min-w-0">
      <div className="mb-4 flex items-end justify-between gap-4">
        <div>
          <h3 className="text-xl font-semibold text-app-text">{title}</h3>
          <p className="mt-1 text-sm text-app-muted">{tracks.length} 首歌曲</p>
        </div>

        <label className="flex h-10 w-48 shrink-0 items-center gap-2 rounded-app-pill border border-app-border bg-app-panel px-4 text-app-muted backdrop-blur-app-panel focus-within:border-app-border-strong">
          <Search className="size-4 shrink-0" />
          <input
            className="min-w-0 flex-1 bg-transparent text-sm text-app-text outline-none placeholder:text-app-muted"
            placeholder="筛选歌曲"
            aria-label={`筛选${title}`}
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
          />
        </label>
      </div>

      {tracks.length > 0 ? (
        <div className="space-y-2 shadow-app-panel">
          {tracks.map(({ meta, viewTrack, track }) => (
            <div key={`${track.id}-${meta}`} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
              <TrackListRow
                active={currentTrackId === track.id}
                artistClassName="profile-track-artist"
                isResolving={resolvingTrackId === track.id}
                track={viewTrack}
                onPlay={() => onPlay(track)}
              />
              <span className="hidden min-w-20 px-3 py-2 text-center text-xs font-medium text-app-muted sm:inline-block">
                {meta}
              </span>
            </div>
          ))}
        </div>
      ) : (
        <div className="flex min-h-56 items-center justify-center rounded-app-2xl px-6 text-center text-sm text-app-muted">
          {emptyText}
        </div>
      )}
    </section>
  )
}
