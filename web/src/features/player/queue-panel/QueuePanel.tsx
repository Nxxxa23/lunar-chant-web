import { useMemo, useState } from 'react'
import { ListMusic, Music2, Repeat, Search, Shuffle } from 'lucide-react'
import { useAccountState } from '@/features/auth/useAccountState'
import { getMusicProviderLabel } from '@/shared/lib/musicProvider'
import { matchTrackKeyword } from '@/shared/lib/trackUtils'
import { cn } from '@/shared/lib/utils'
import type { Track } from '@/shared/types'
import { CachedImage } from '@/shared/ui/CachedImage'
import { VipBadge } from '@/shared/ui/VipBadge'
import type { PlayMode } from '../playerStore'
import { PlayerModeButton } from '../shared/PlayerModeButton'
import { PlayerPanelHeader } from '../shared/PlayerPanelHeader'
import { playerPanelClass, playerPanelInputClass, playerQueueSelectedClass } from '../shared/playerPanelStyles'

interface QueuePanelProps {
  queueIndex: number
  isOpen: boolean
  playMode: PlayMode
  queue: Track[]
  onClose: () => void
  onPlayModeChange: (playMode: PlayMode) => void
  onPlayTrack: (track: Track, index: number) => void
}

export function QueuePanel({
  queueIndex,
  isOpen,
  playMode,
  queue,
  onClose,
  onPlayModeChange,
  onPlayTrack,
}: QueuePanelProps) {
  const [queueQuery, setQueueQuery] = useState('')
  const { session } = useAccountState()
  const filteredQueue = useMemo(() => isOpen ? queue.map((track, index) => ({ track, index }))
    .filter(({ track }) => matchTrackKeyword(track, queueQuery)) : [], [queue, queueQuery, isOpen])

  return (
    <aside aria-label="播放列表" aria-hidden={!isOpen} inert={!isOpen} className={cn(playerPanelClass, isOpen ? 'player-side-panel-open' : 'player-side-panel-closed')}>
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
          aria-label="筛选当前播放列表"
          value={queueQuery}
          onChange={(event) => setQueueQuery(event.target.value)}
        />
      </label>

      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto scrollbar-hide">
        {!filteredQueue.length && <p role="status" className="py-6 text-center text-sm text-player-panel-muted">{queue.length ? '没有匹配的歌曲' : '播放列表为空'}</p>}
        {filteredQueue.map(({ track, index }) => {
          const binding = session.accounts.find((item) => item.provider === track.source)
          const reason = !binding ? '未绑定' : binding.authorizationStatus === 'REAUTH_REQUIRED' ? '需要重新授权' : ''
          return (
          <button
            key={index}
            aria-current={index === queueIndex ? 'true' : undefined}
            type="button"
            className={cn(
              'grid w-full grid-cols-[44px_minmax(0,1fr)] items-center gap-3 rounded-app-xl border border-transparent px-3 py-2 text-left text-player-panel-text transition hover:bg-player-panel-surface',
              reason && 'opacity-70',
              index === queueIndex && playerQueueSelectedClass,
            )}
            onClick={() => onPlayTrack(track, index)}
          >
            <span className="flex size-11 items-center justify-center overflow-hidden rounded-app-lg bg-player-panel-surface text-player-panel-muted">
              {track.coverUrl ? <CachedImage src={track.coverUrl} alt="" imageSize={96} className="size-full object-cover" /> : <Music2 className="size-5" />}
            </span>
            <span className="min-w-0">
              <span className="flex min-w-0 items-center gap-1.5">
                <span className="truncate bg-transparent text-sm font-medium">{track.title}</span>
                {track.playbackRequirement === 'vip' && <VipBadge tier={track.playbackMembership} />}
              </span>
              <span className="block truncate bg-transparent text-xs text-player-panel-muted">{[getMusicProviderLabel(track.source), reason, track.artist].filter(Boolean).join(' · ')}</span>
            </span>
          </button>
        )})}
      </div>
    </aside>
  )
}
