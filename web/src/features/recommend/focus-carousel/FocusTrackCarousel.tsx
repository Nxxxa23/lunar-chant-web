import { useEffect, useRef, type PointerEvent } from 'react'
import { FavoriteButton, AddToPlaylist } from '@/features/favorites/TrackActions'
import { Loader2, Play } from 'lucide-react'
import { cn } from '@/shared/lib/utils'
import { Button } from '@/shared/ui/button'
import { MediaCard } from '@/shared/ui/MediaCard'
import { VipBadge } from '@/shared/ui/VipBadge'
import { playbackMembership, trackPlaybackRequirement } from '@/shared/lib/trackContract'
import type { Track } from '@/shared/contracts'
import type { RecommendSectionKey } from '../recommendStore'

interface FocusTrackCarouselProps {
  currentTrackId?: string
  loading: boolean
  error?: string
  resolvingTrackId: string | null
  sectionKey: RecommendSectionKey
  selectedIndex: number
  saveActiveIndex: (section: RecommendSectionKey, index: number) => void
  title: string
  tracks: Track[]
  onPlay: (track: Track) => void
}

export function FocusTrackCarousel({
  currentTrackId,
  loading,
  error,
  resolvingTrackId,
  sectionKey,
  selectedIndex,
  saveActiveIndex,
  title,
  tracks,
  onPlay,
}: FocusTrackCarouselProps) {
  const activeIndex = Math.min(selectedIndex, 11, Math.max(0, tracks.length - 1))
  const setActiveIndex = saveActiveIndex
  const carouselRef = useRef<HTMLDivElement | null>(null)
  const dragStartXRef = useRef<number | null>(null)
  const dragStartIndexRef = useRef(0)
  const moved = useRef(false)
  const visibleTracks = tracks.slice(0, 12)

  useEffect(() => {
    const element = carouselRef.current

    if (!element) {
      return undefined
    }

    function handleNativeWheel(event: globalThis.WheelEvent) {
      if (Math.abs(event.deltaX) <= Math.abs(event.deltaY)) {
        return
      }

      event.preventDefault()
      event.stopPropagation()
      setActiveIndex(sectionKey, Math.min(Math.max(activeIndex + (event.deltaX > 0 ? 1 : -1), 0), Math.max(visibleTracks.length - 1, 0)))
    }

    element.addEventListener('wheel', handleNativeWheel, { passive: false })

    return () => element.removeEventListener('wheel', handleNativeWheel)
  }, [activeIndex, sectionKey, setActiveIndex, visibleTracks.length])

  function moveToIndex(index: number) {
    setActiveIndex(sectionKey, Math.min(Math.max(index, 0), Math.max(visibleTracks.length - 1, 0)))
  }

  function handlePointerDown(event: PointerEvent<HTMLDivElement>) {
    moved.current = false
    dragStartXRef.current = event.clientX
    dragStartIndexRef.current = activeIndex
    if (event.target instanceof Element) event.target.setPointerCapture(event.pointerId)
  }

  function handlePointerMove(event: PointerEvent<HTMLDivElement>) {
    if (dragStartXRef.current === null) {
      return
    }

    const offset = Math.round((dragStartXRef.current - event.clientX) / 120)
    if (offset) moved.current = true
    moveToIndex(dragStartIndexRef.current + offset)
  }

  function handlePointerEnd() {
    dragStartXRef.current = null
  }

  return (
    <section className="pt-5 sm:px-10">
      <h3 className="text-xl font-semibold">{title}</h3>
      {error && <p role="alert" className="mt-3 break-words text-sm text-app-muted">{error}</p>}
      {(loading || visibleTracks.length > 0 || !error) &&
      <div
        ref={carouselRef}
        role="group" aria-label={title} tabIndex={0}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
          event.preventDefault()
          moveToIndex(activeIndex + (event.key === 'ArrowLeft' ? -1 : 1))
        }}
        className="focus-carousel relative touch-pan-y cursor-grab overflow-hidden overscroll-x-contain active:cursor-grabbing"
        onClickCapture={(event) => {
          if (moved.current && event.detail > 0) event.stopPropagation()
          moved.current = false
        }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
      >
        {loading ? (
          <div aria-hidden="true" className="absolute inset-0">
            {[-1, 0, 1].map((offset) => (
              <div
                key={offset}
                className="absolute left-1/2 top-1/2 rounded-[32px] border border-app-border bg-app-panel shadow-app-panel"
                style={carouselCardStyle(offset)}
              />
            ))}
          </div>
        ) : visibleTracks.length > 0 ? (
          <div className="recommend-content-reveal absolute inset-x-0 top-0 flex h-full items-center justify-center">
            {visibleTracks.map((track, index) => (
              <RecommendFocusCard
                key={track.id}
                active={currentTrackId === track.id}
                carouselIndex={index}
                focusIndex={activeIndex}
                isResolving={resolvingTrackId === track.id}
                track={track}
                onPlay={() => onPlay(track)}
                onSelect={() => moveToIndex(index)}
              />
            ))}
          </div>
        ) : (
          <div className="flex h-full items-center justify-center rounded-app-3xl text-app-muted shadow-app-panel backdrop-blur-app-panel">
            暂时没有推荐歌曲
          </div>
        )}
      </div>}
    </section>
  )
}

function carouselCardStyle(offset: number) {
  const distance = Math.abs(offset)
  const [width, height] = [[300, 400], [260, 330], [200, 260], [128, 226]][Math.min(distance, 3)]
  const translateX = offset * (distance <= 1 ? 138 : 112)
  const translateY = distance === 0 ? 0 : distance === 1 ? 8 : 20
  return {
    width: `calc(var(--focus-width) * ${width / 300})`,
    height: `calc(var(--focus-width) * ${height / 300})`,
    transform: `translate(calc(-50% + ${translateX}px), calc(-50% + ${translateY}px))`,
    zIndex: 30 - distance,
    opacity: distance > 3 ? 0 : 1,
    filter: distance === 0 ? 'brightness(1)' : `brightness(var(--carousel-brightness-${Math.min(distance, 3)}))`,
  }
}

interface RecommendFocusCardProps {
  active: boolean
  carouselIndex: number
  focusIndex: number
  isResolving: boolean
  track: Track
  onPlay: () => void
  onSelect: () => void
}

function RecommendFocusCard({
  track,
  carouselIndex,
  focusIndex,
  active,
  isResolving,
  onPlay,
  onSelect,
}: RecommendFocusCardProps) {
  const offset = carouselIndex - focusIndex

  return (
    <MediaCard
      active={active}
      coverUrl={track.coverUrl}
      overlayClassName="media-shade media-shade-recommend"
      className={cn(
        'absolute left-1/2 top-1/2 transition-all duration-500',
        Math.abs(offset) > 3 && 'pointer-events-none',
      )}
      style={carouselCardStyle(offset)}
    >
      <button type="button" className="absolute inset-0 z-0 text-left" aria-current={offset === 0 ? true : undefined} tabIndex={Math.abs(offset) > 3 ? -1 : 0} onClick={onSelect}>
        <div className="media-caption absolute inset-x-0 bottom-0 z-10 px-5 pb-5">
          <div className="flex min-w-0 items-start gap-2">
            <p className="line-clamp-2 bg-transparent text-xl font-semibold">{track.title}</p>
            {trackPlaybackRequirement(track) === 'vip' && <VipBadge tier={playbackMembership(track.provider, track.providerData.playbackMembership)} />}
          </div>
          <p className="media-subtitle mt-1 truncate bg-transparent text-sm">{track.artists.join(' / ')}</p>
        </div>
      </button>

      {offset === 0 && <div className="absolute top-5 left-5 z-30 flex gap-2">
        <Button
          type="button"
          size="icon"
          variant="subtle"
          aria-label="播放歌曲"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation()
            onPlay()
          }}
        >
          {isResolving ? <Loader2 className="animate-spin" /> : <Play className="fill-current" />}
        </Button>
        <FavoriteButton track={track} floating />
        <AddToPlaylist track={track} floating />
      </div>}
    </MediaCard>
  )
}
