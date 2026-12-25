import { Heart } from 'lucide-react'
import { TrackListRow } from '@/shared/ui/TrackListRow'
import type { Track } from '@/shared/contracts'
import { toViewTrack } from '@/shared/lib/trackContract'

interface RecommendSongListProps {
  currentTrackId?: string
  favoriteTrackIds: string[]
  loading: boolean
  resolvingTrackId: string | null
  title: string
  tracks: Track[]
  onFavorite: (track: Track) => void
  onPlay: (track: Track) => void
}

export function RecommendSongList({
  currentTrackId,
  favoriteTrackIds,
  loading,
  resolvingTrackId,
  title,
  tracks,
  onFavorite,
  onPlay,
}: RecommendSongListProps) {
  return (
    <section>
      <div className="mb-4 flex items-end justify-between gap-4">
        <div>
          <h3 className="text-xl font-semibold">{title}</h3>
          <p className="mt-1 min-h-5 text-sm text-app-muted">{loading ? null : `${tracks.length} 首歌曲`}</p>
        </div>
      </div>

      {loading ? (
        <div aria-hidden="true" className="grid gap-2">
          {[0, 1, 2].map((row) => <div key={row} className="h-16 rounded-app-xl bg-app-panel" />)}
        </div>
      ) : tracks.length > 0 ? (
        <div className="recommend-content-reveal space-y-2 shadow-app-panel">
          {tracks.slice(0, 18).map((track) => (
            <TrackListRow
              key={track.id}
              active={currentTrackId === track.id}
              artistClassName="recommend-track-artist"
              isResolving={resolvingTrackId === track.id}
              track={toViewTrack(track)}
              onPlay={() => onPlay(track)}
              rightActions={[
                {
                  ariaLabel: '收藏歌曲',
                  icon: Heart,
                  isActive: favoriteTrackIds.includes(track.id),
                  key: 'favorite',
                  onClick: () => onFavorite(track),
                },
              ]}
            />
          ))}
        </div>
      ) : (
        <div className="flex min-h-56 items-center justify-center rounded-app-2xl bg-app-panel-strong text-sm text-app-muted">
          暂无歌曲
        </div>
      )}
    </section>
  )
}
