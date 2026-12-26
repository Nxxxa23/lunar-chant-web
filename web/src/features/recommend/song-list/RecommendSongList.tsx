import { TrackListRow } from '@/shared/ui/TrackListRow'
import type { Track } from '@/shared/contracts'
import { toViewTrack } from '@/shared/lib/trackContract'

interface RecommendSongListProps {
  currentTrackId?: string
  loading: boolean
  error?: string
  resolvingTrackId: string | null
  title: string
  tracks: Track[]
  onPlay: (track: Track) => void
}

export function RecommendSongList({
  currentTrackId,
  loading,
  error,
  resolvingTrackId,
  title,
  tracks,
  onPlay,
}: RecommendSongListProps) {
  return (
    <section>
      <div className="mb-4 flex items-end justify-between gap-4">
        <div>
          <h3 className="text-xl font-semibold">{title}</h3>
          <p className="mt-1 min-h-5 text-sm text-app-muted">{loading || (error && !tracks.length) ? null : `${tracks.length} 首歌曲`}</p>
        </div>
      </div>

      {error && <p role="alert" className="mb-4 break-words text-sm text-app-muted">{error}</p>}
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
              siteTrack={track}
            />
          ))}
        </div>
      ) : !error && (
        <div className="flex min-h-56 items-center justify-center rounded-app-2xl bg-app-panel-strong text-sm text-app-muted">
          暂无歌曲
        </div>
      )}
    </section>
  )
}
