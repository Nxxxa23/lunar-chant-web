import { useState } from 'react'
import { Check, ListMusic, Search } from 'lucide-react'
import { safeLowerText } from '@/shared/lib/trackUtils'
import { cn } from '@/shared/lib/utils'
import type { Playlist } from '@/shared/contracts'
import type { Track } from '@/shared/types'
import { Button } from '@/shared/ui/button'
import { PlayerPanelHeader } from '../shared/PlayerPanelHeader'
import {
  playerModeSelectedClass,
  playerPanelButtonClass,
  playerPanelClass,
  playerPanelInputClass,
  playerQueueSelectedClass,
} from '../shared/playerPanelStyles'

interface AddToPlaylistPanelProps {
  currentTrack: Track | null
  isOpen: boolean
  error?: string
  saving: boolean
  playlists: Playlist[]
  selectedPlaylistIds: string[]
  onClose: () => void
  onConfirm: () => void
  onTogglePlaylist: (playlistId: string) => void
}

export function AddToPlaylistPanel({
  currentTrack,
  isOpen,
  error,
  saving,
  playlists,
  selectedPlaylistIds,
  onClose,
  onConfirm,
  onTogglePlaylist,
}: AddToPlaylistPanelProps) {
  const [playlistQuery, setPlaylistQuery] = useState('')
  const filteredPlaylists = playlists.filter((playlist) => matchPlaylistKeyword(playlist, playlistQuery))

  return (
    <aside aria-hidden={!isOpen} inert={!isOpen} className={cn(playerPanelClass, isOpen ? 'player-side-panel-open' : 'player-side-panel-closed')}>
      <PlayerPanelHeader title="加入歌单" onClose={onClose} />

      <div className="mb-4 rounded-app-xl border border-player-panel-border bg-player-panel-surface p-3">
        <p className="truncate text-sm font-medium text-player-panel-text">{currentTrack?.title ?? '未选择歌曲'}</p>
        <p className="mt-1 truncate text-xs text-player-panel-muted">{currentTrack?.artist ?? '请先播放一首歌，再加入歌单'}</p>
      </div>

      <label className={playerPanelInputClass}>
        <Search className="size-4" />
        <input
          className="min-w-0 flex-1 bg-transparent text-sm text-player-panel-text outline-none placeholder:text-player-panel-muted"
          placeholder="搜索歌单"
          value={playlistQuery}
          onChange={(event) => setPlaylistQuery(event.target.value)}
        />
      </label>

      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto scrollbar-hide">
        {filteredPlaylists.length > 0 ? (
          filteredPlaylists.map((playlist) => {
            const isSelected = selectedPlaylistIds.includes(playlist.id)

            return (
              <button
                key={playlist.id}
                type="button"
                className={cn(
                  'grid w-full grid-cols-[44px_1fr_32px] items-center gap-3 rounded-app-xl border border-transparent px-3 py-2 text-left text-player-panel-text transition hover:bg-player-panel-surface',
                  isSelected && playerQueueSelectedClass,
                )}
                onClick={() => onTogglePlaylist(playlist.id)}
              >
                <span className="flex size-11 items-center justify-center overflow-hidden rounded-app-lg bg-player-panel-surface text-player-panel-muted">
                  <ListMusic className="size-5" />
                </span>
                <span className="min-w-0">
                  <span className="block truncate bg-transparent text-sm font-medium">{playlist.title}</span>
                  <span className="block truncate bg-transparent text-xs text-player-panel-muted">{playlist.members.length} 首歌曲</span>
                </span>
                <span
                  className={cn(
                    'flex size-7 items-center justify-center rounded-full border border-player-panel-border bg-player-panel-surface text-player-panel-muted',
                    isSelected && playerModeSelectedClass,
                  )}
                >
                  {isSelected ? <Check className="size-4" /> : null}
                </span>
              </button>
            )
          })
        ) : (
          <div className="rounded-app-xl border border-player-panel-border bg-player-panel-surface px-4 py-6 text-center text-sm text-player-panel-muted">
            没有匹配的歌单
          </div>
        )}
      </div>

      {error ? <p role="alert" className="mt-3 text-sm text-app-danger">{error}</p> : null}
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className={cn('mt-4 w-full', selectedPlaylistIds.length > 0 ? playerModeSelectedClass : playerPanelButtonClass)}
        disabled={saving || !currentTrack || selectedPlaylistIds.length === 0}
        onClick={onConfirm}
      >
        {saving ? '正在保存…' : '加入 ' + selectedPlaylistIds.length + ' 个歌单'}
      </Button>
    </aside>
  )
}

function matchPlaylistKeyword(playlist: Playlist, keyword: string) {
  const normalizedKeyword = keyword.trim().toLowerCase()

  if (!normalizedKeyword) {
    return true
  }

  return [playlist.title, playlist.description].some((value) => safeLowerText(value).includes(normalizedKeyword))
}
