import { useState } from 'react'
import { ListMusic, Music2, Repeat, Search, Shuffle } from 'lucide-react'
import { matchTrackKeyword } from '@/shared/lib/trackUtils'
import { cn } from '@/shared/lib/utils'
import type { Track } from '@/shared/types'
import { CachedImage } from '@/shared/ui/CachedImage'
import type { PlayMode } from '../playerStore'
import { PlayerModeButton } from '../shared/PlayerModeButton'
import { PlayerPanelHeader } from '../shared/PlayerPanelHeader'
import { playerPanelClass, playerPanelInputClass, playerQueueSelectedClass } from '../shared/playerPanelStyles'

interface QueuePanelProps {
  currentTrack: Track | null
  isOpen: boolean
  playMode: PlayMode
  queue: Track[]
  onClose: () => void
  onPlayModeChange: (playMode: PlayMode) => void
  onPlayTrack: (track: Track) => void
}

export function QueuePanel({
  currentTrack,
  isOpen,
  playMode,
  queue,
  onClose,
  onPlayModeChange,
  onPlayTrack,
}: QueuePanelProps) {
  const [queueQuery, setQueueQuery] = useState('')
  const filteredQueue = queue.filter((track) => matchTrackKeyword(track, queueQuery))

  return (
    <aside className={cn(playerPanelClass, isOpen ? 'player-side-panel-open' : 'player-side-panel-closed')}>
      <PlayerPanelHeader title="播放列表" onClose={onClose} />

      <div className="mb-4 grid grid-cols-3 gap-2">
        <PlayerModeButton active={playMode === 'sequence'} icon={<ListMusic />} label="顺序" onClick={() => onPlayModeChange('sequence')} />
        <PlayerModeButton active={playMode === 'shuffle'} icon={<Shuffle />} label="随机" onClick={() => onPlayModeChange('shuffle')} />
        <PlayerModeButton active={playMode === 'repeat-one'} icon={<Repeat />} label="单曲循环" onClick={() => onPlayModeChange('repeat-one')} />
      </div>

      <label className={playerPanelInputClass}>
        <Search className="size-4" />
        <input
          className="min-w-0 flex-1 bg-transparent text-sm text-player-panel-text outline-none placeholder:text-player-panel-muted"
          placeholder="筛选当前播放列表"
          value={queueQuery}
          onChange={(event) => setQueueQuery(event.target.value)}
        />
      </label>

      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto scrollbar-hide">
        {filteredQueue.map((track) => (
          <button
            key={track.id}
            type="button"
            className={cn(
              'grid w-full grid-cols-[44px_1fr] items-center gap-3 rounded-app-xl border border-transparent px-3 py-2 text-left text-player-panel-text transition hover:bg-player-panel-surface',
              currentTrack?.id === track.id && playerQueueSelectedClass,
            )}
            onClick={() => onPlayTrack(track)}
          >
            <span className="flex size-11 items-center justify-center overflow-hidden rounded-app-lg bg-player-panel-surface text-player-panel-muted">
              {track.coverUrl ? <CachedImage src={track.coverUrl} alt="" imageSize={96} className="size-full object-cover" /> : <Music2 className="size-5" />}
            </span>
            <span className="min-w-0">
              <span className="block truncate bg-transparent text-sm font-medium">{track.title}</span>
              <span className="block truncate bg-transparent text-xs text-player-panel-muted">{track.artist}</span>
            </span>
          </button>
        ))}
      </div>
    </aside>
  )
}
