import { FavoriteButton, AddToPlaylist } from '@/features/favorites/TrackActions'
import type { Track as SiteTrack } from '@/shared/contracts'
import { Loader2, Music2, Play, type LucideIcon } from 'lucide-react'
import { useAccountState } from '@/features/auth/useAccountState'
import { getMusicProviderLabel } from '@/shared/lib/musicProvider'
import { playbackUnavailable } from '@/features/player/playbackAuthorization'
import { cn } from '@/shared/lib/utils'
import type { Track } from '@/shared/types'
import { Button } from './button'
import { CachedImage } from './CachedImage'
import { VipBadge } from './VipBadge'

interface TrackListRowProps {
  active?: boolean
  artistClassName?: string
  isResolving?: boolean
  rightActions?: TrackListRowAction[]
  track: Track
  siteTrack: SiteTrack
  sourceName?: string
  metadata?: string
  onChoose?: () => void
  onPlay: () => void
}

export interface TrackListRowAction {
  ariaLabel: string
  disabled?: boolean
  icon: LucideIcon
  isActive?: boolean
  key: string
  onClick: () => void
}

export function TrackListRow({
  active = false,
  artistClassName,
  isResolving = false,
  rightActions = [],
  track,
  siteTrack,
  sourceName,
  metadata,
  onChoose,
  onPlay,
}: TrackListRowProps) {
  const { session } = useAccountState()
  const binding = session.accounts.find((item) => item.provider === track.source)
  const reason = !binding ? '未绑定' : binding.authorizationStatus === 'REAUTH_REQUIRED' ? '需要重新授权' : ''
  function play() {
    if (isResolving) return
    onChoose?.()
    if (reason) playbackUnavailable(track.source)
    else onPlay()
  }
  return (
    <div
      role="button"
      tabIndex={0}
      className={cn(
        'grid cursor-pointer min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-1 rounded-app-xl px-1 py-3 sm:gap-4 sm:px-4 transition hover:bg-app-panel-strong',
        active && 'music-row-selected-jelly ring-1 ring-app-border-strong shadow-app-panel',
      )}
      onClick={play}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          play()
        }
      }}
    >
      <div className={cn('flex min-w-0 items-center gap-2 text-left sm:gap-3', reason && 'text-app-muted')}>
        <div className={cn('flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-app-lg bg-app-panel-strong text-app-muted', reason && 'opacity-60')}>
          {track.coverUrl ? <CachedImage src={track.coverUrl} alt="" imageSize={96} className="size-full object-cover" /> : <Music2 className="size-5" />}
        </div>
        <div className="min-w-0">
          <div className="flex min-w-0 items-center gap-1.5">
            <p className="truncate bg-transparent font-medium">{track.title}</p>
            {track.playbackRequirement === 'vip' && <VipBadge tier={track.playbackMembership} />}
          </div>
          <p title={sourceName} className={cn('truncate bg-transparent text-xs text-app-muted', artistClassName)}>
            {[getMusicProviderLabel(track.source), sourceName, reason, sourceName ? undefined : track.artist].filter(Boolean).join(' · ')}
          </p>
          {metadata && <p className="mt-0.5 flex min-w-0 gap-2 text-xs text-app-muted">
            <span className="shrink-0 tabular-nums">{metadata}</span>
            {sourceName && <span className="truncate">{track.artist}</span>}
          </p>}
        </div>
      </div>

      <div className="flex gap-0 sm:gap-1">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="播放歌曲" className={reason ? 'opacity-60' : undefined}
          disabled={isResolving}
          onClick={(event) => {
            event.stopPropagation()
            play()
          }}
        >
          {isResolving ? <Loader2 className="animate-spin" /> : <Play className="fill-current" />}
        </Button>
        <FavoriteButton track={siteTrack} />
        <AddToPlaylist track={siteTrack} />
        {rightActions.map((action) => {
          const Icon = action.icon

          return (
            <Button
              key={action.key}
              type="button"
              variant="ghost"
              size="icon"
              aria-label={action.ariaLabel}
              disabled={action.disabled}
              className="transition motion-safe:active:scale-90"
              onClick={(event) => {
                // 右侧操作按钮不冒泡到整行，避免点击收藏/删除时同时触发播放。
                event.stopPropagation()
                action.onClick()
              }}
            >
              <Icon className={cn(action.isActive && 'fill-current text-app-accent')} />
            </Button>
          )
        })}
      </div>
    </div>
  )
}
