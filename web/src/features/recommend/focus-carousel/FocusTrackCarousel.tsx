import { useEffect, useRef, type PointerEvent } from 'react'
import { Heart, Loader2, Play } from 'lucide-react'
import { cn } from '@/shared/lib/utils'
import { Button } from '@/shared/ui/button'
import { MediaCard } from '@/shared/ui/MediaCard'
import type { Track } from '@/shared/contracts'
import type { RecommendSectionKey } from '../recommendStore'

interface FocusTrackCarouselProps {
  currentTrackId?: string
  favoriteTrackIds: string[]
  loading: boolean
  resolvingTrackId: string | null
  sectionKey: RecommendSectionKey
  selectedIndex: number
  saveActiveIndex: (section: RecommendSectionKey, index: number) => void
  title: string
  tracks: Track[]
  onFavorite: (track: Track) => void
  onPlay: (track: Track) => void
}

export function FocusTrackCarousel({
  currentTrackId,
  favoriteTrackIds,
  loading,
  resolvingTrackId,
  sectionKey,
  selectedIndex,
  saveActiveIndex,
  title,
  tracks,
  onFavorite,
  onPlay,
}: FocusTrackCarouselProps) {
  const activeIndex = Math.min(selectedIndex, Math.max(0, tracks.length - 1))
  const setActiveIndex = saveActiveIndex
  const carouselRef = useRef<HTMLDivElement | null>(null)
  const dragStartXRef = useRef<number | null>(null)
  const dragStartIndexRef = useRef(0)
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
    dragStartXRef.current = event.clientX
    dragStartIndexRef.current = activeIndex
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  function handlePointerMove(event: PointerEvent<HTMLDivElement>) {
    if (dragStartXRef.current === null) {
      return
    }

    const offset = Math.round((dragStartXRef.current - event.clientX) / 120)
    moveToIndex(dragStartIndexRef.current + offset)
  }

  function handlePointerEnd() {
    dragStartXRef.current = null
  }

  return (
    <section className="px-10 pt-5">
      <h3 className="text-xl font-semibold">{title}</h3>
      <div
        ref={carouselRef}
        className="relative h-110 cursor-grab overflow-hidden overscroll-contain active:cursor-grabbing"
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
                isFavorite={favoriteTrackIds.includes(track.id)}
                isResolving={resolvingTrackId === track.id}
                track={track}
                onFavorite={() => onFavorite(track)}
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
      </div>
    </section>
  )
}

function carouselCardStyle(offset: number) {
  const distance = Math.abs(offset)
  const translateX = offset * (distance <= 1 ? 138 : 112)
  const translateY = distance === 0 ? 0 : distance === 1 ? 8 : 20
  return {
    width: distance === 0 ? 300 : distance === 1 ? 260 : distance === 2 ? 200 : 128,
    height: distance === 0 ? 400 : distance === 1 ? 330 : distance === 2 ? 260 : 226,
    transform: `translate(calc(-50% + ${translateX}px), calc(-50% + ${translateY}px))`,
    zIndex: 30 - distance,
    opacity: distance > 3 ? 0 : 1,
    filter: distance === 0 ? 'brightness(1)' : `brightness(${Math.max(0.38, 0.76 - distance * 0.12)})`,
  }
}

interface RecommendFocusCardProps {
  active: boolean
  carouselIndex: number
  focusIndex: number
  isFavorite: boolean
  isResolving: boolean
  track: Track
  onFavorite: () => void
  onPlay: () => void
  onSelect: () => void
}

function RecommendFocusCard({
  track,
  carouselIndex,
  focusIndex,
  active,
  isFavorite,
  isResolving,
  onPlay,
  onFavorite,
  onSelect,
}: RecommendFocusCardProps) {
  const offset = carouselIndex - focusIndex

  return (
    <MediaCard
      active={active}
      coverUrl={track.coverUrl}
      overlayClassName="bg-gradient-to-t from-black/84 via-black/20 to-white/8"
      className={cn(
        'absolute left-1/2 top-1/2 transition-all duration-500',
        Math.abs(offset) > 3 && 'pointer-events-none',
      )}
      style={carouselCardStyle(offset)}
    >
      <button type="button" className="absolute inset-0 z-0 text-left" onClick={onSelect}>
        <div className="absolute bottom-5 left-5 right-5 z-10">
          <p className="line-clamp-2 bg-transparent text-xl font-semibold text-white">{track.title}</p>
          <p className="mt-1 truncate bg-transparent text-sm text-white/70">{track.artists.join(' / ')}</p>
        </div>
      </button>

      <div className="absolute bottom-5 right-5 z-30 flex gap-2">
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
        <Button
          type="button"
          size="icon"
          variant="subtle"
          aria-label="收藏歌曲"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation()
            onFavorite()
          }}
        >
          <Heart className={cn(isFavorite && 'fill-current text-app-accent')} />
        </Button>
      </div>
    </MediaCard>
  )
}
