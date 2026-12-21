import { Loader2, Music2, Play, type LucideIcon } from 'lucide-react'
import { cn } from '@/shared/lib/utils'
import type { Track } from '@/shared/types'
import { Button } from './button'
import { CachedImage } from './CachedImage'

interface TrackListRowProps {
  active?: boolean
  artistClassName?: string
  isResolving?: boolean
  rightActions?: TrackListRowAction[]
  track: Track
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
  onPlay,
}: TrackListRowProps) {
  return (
    <div
      role="button"
      tabIndex={0}
      className={cn(
        'grid cursor-pointer grid-cols-[1fr_auto] items-center gap-4 rounded-app-xl px-4 py-3 transition hover:bg-app-panel-strong',
        active && 'music-row-selected-jelly ring-1 ring-app-border-strong shadow-app-panel',
      )}
      onClick={onPlay}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onPlay()
        }
      }}
    >
      <div className="flex min-w-0 items-center gap-3 text-left">
        <div className="flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-app-lg bg-app-panel-strong text-app-muted">
          {track.coverUrl ? <CachedImage src={track.coverUrl} alt="" imageSize={96} className="size-full object-cover" /> : <Music2 className="size-5" />}
        </div>
        <div className="min-w-0">
          <p className="truncate bg-transparent font-medium">{track.title}</p>
          <p className={cn('truncate bg-transparent text-xs text-app-muted', artistClassName)}>{track.artist}</p>
        </div>
      </div>

      <div className="flex gap-1">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Play track"
          disabled={isResolving}
          onClick={(event) => {
            event.stopPropagation()
            onPlay()
          }}
        >
          {isResolving ? <Loader2 className="animate-spin" /> : <Play className="fill-current" />}
        </Button>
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
              className="transition"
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
