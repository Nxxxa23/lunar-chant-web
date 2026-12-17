import { useMemo } from 'react'
import { normalizeImageUrl } from '@/shared/lib/imageCache'
import { cn } from '@/shared/lib/utils'
import type { Track } from '@/shared/types'

interface CoverPanelProps {
  coverIsCircle: boolean
  coverRotationDeg: number
  currentTrack: Track | null
  titleColor: string
}

export function CoverPanel({ coverIsCircle, coverRotationDeg, currentTrack, titleColor }: CoverPanelProps) {
  const coverBackgroundUrl = useMemo(() => normalizeImageUrl(currentTrack?.coverUrl, 640), [currentTrack?.coverUrl])

  return (
    <section className="relative z-10 flex min-h-0 flex-col items-center justify-center">
      <div className={cn('relative flex size-90 items-center justify-center bg-black/20 shadow-app-cover', coverIsCircle ? 'rounded-full' : 'rounded-app-3xl')}>
        <div className={cn('absolute inset-0 bg-[radial-gradient(circle,rgba(255,255,255,0.18),transparent_58%)] blur-2xl', coverIsCircle ? 'rounded-full' : 'rounded-app-3xl')} />

        <div
          className={cn(
            'relative size-80 border border-white/14 bg-cover bg-center p-3 shadow-app-cover',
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

      <div className="mt-7 max-w-md text-center">
        <h2 className="truncate bg-transparent text-3xl font-semibold tracking-[-0.04em]" style={{ color: titleColor }}>
          {currentTrack?.title ?? '未选择歌曲'}
        </h2>
        <p className="mt-2 truncate bg-transparent text-sm font-medium" style={{ color: titleColor, opacity: 0.76 }}>
          {currentTrack ? currentTrack.artist : '请先在音乐页播放一首歌'}
        </p>
      </div>
    </section>
  )
}
