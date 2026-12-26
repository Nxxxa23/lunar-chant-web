import { useMemo } from 'react'
import { normalizeImageUrl } from '@/shared/lib/imageCache'
import { getMusicProviderLabel } from '@/shared/lib/musicProvider'
import { cn } from '@/shared/lib/utils'
import type { Track } from '@/shared/types'
import { getQualityOption, isQualityProvider } from '@/shared/lib/playbackQuality'
import { VipBadge } from '@/shared/ui/VipBadge'
import { usePlayerStore } from '../playerStore'

interface CoverPanelProps {
  coverIsCircle: boolean
  coverRotationDeg: number
  currentTrack: Track | null
}

export function CoverPanel({ coverIsCircle, coverRotationDeg, currentTrack }: CoverPanelProps) {
  const quality = usePlayerStore((state) => state.mediaQuality)
  const preview = usePlayerStore((state) => state.mediaPreview)
  const audioQuality = isQualityProvider(currentTrack?.source) ? getQualityOption(currentTrack.source, quality)?.label : undefined
  const coverBackgroundUrl = useMemo(() => normalizeImageUrl(currentTrack?.coverUrl, 640), [currentTrack?.coverUrl])

  return (
    <section className="relative z-10 flex min-h-0 flex-col items-center justify-center">
      <div className={cn('player-cover relative flex size-[min(48vw,26dvh)] shrink-0 md:size-[min(34vw,45dvh,22.5rem)] items-center justify-center bg-black/20 shadow-app-cover', coverIsCircle ? 'rounded-full' : 'rounded-app-3xl')}>
        <div className={cn('absolute inset-0 bg-[radial-gradient(circle,rgba(255,255,255,0.18),transparent_58%)] blur-2xl', coverIsCircle ? 'rounded-full' : 'rounded-app-3xl')} />

        <div
          className={cn(
            'relative size-[89%] border border-white/14 bg-cover bg-center p-3 shadow-app-cover',
            coverIsCircle ? 'rounded-full' : 'rounded-app-3xl',
          )}
          style={{
            backgroundImage: coverBackgroundUrl
              ? `url(${JSON.stringify(coverBackgroundUrl)})`
              : 'conic-gradient(from 140deg,#f8eee7,#e96b45,#3b1d22,#f1b283,#f8eee7)',
            transform: coverIsCircle ? `rotate(${coverRotationDeg}deg)` : undefined,
          }}
        >
          <div className={cn('flex size-full items-center justify-center bg-black/10', coverIsCircle ? 'rounded-full' : 'rounded-app-2xl')} />
        </div>

      </div>

      <div className="player-track-info mt-3 w-full max-w-md px-3 sm:mt-7 text-center text-player-control-text [text-shadow:0_1px_5px_rgb(0_0_0/65%)]">
        <h2 className="line-clamp-2 wrap-anywhere text-xl font-semibold sm:text-3xl tracking-[-0.04em]" title={currentTrack?.title}>
          {currentTrack?.title ?? '未选择歌曲'}
        </h2>
        <div className="mt-2 flex min-w-0 flex-wrap items-center justify-center gap-x-2 gap-y-1">
          <p className="min-w-0 truncate text-sm font-medium text-white/90">
            {currentTrack ? [getMusicProviderLabel(currentTrack.source), currentTrack.artist, audioQuality, preview ? '试听' : undefined].filter(Boolean).join(' · ') : '选择一首歌开始播放'}
          </p>
          {currentTrack?.playbackRequirement === 'vip' && <VipBadge tier={currentTrack.playbackMembership} />}
        </div>
      </div>
    </section>
  )
}
