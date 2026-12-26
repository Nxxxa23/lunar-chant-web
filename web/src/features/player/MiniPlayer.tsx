import { useMemo } from 'react'
import Link from 'next/link'
import { normalizeImageUrl } from '@/shared/lib/imageCache'
import { cn } from '@/shared/lib/utils'
import { usePlayerStore } from './playerStore'

// MiniPlayer 是底部常驻的圆形悬浮播放器。
// 点击封面进入全屏播放器；播放和暂停先放在全屏播放器底部控制区。
export function MiniPlayer() {
  const currentTrack = usePlayerStore((state) => state.currentTrack)
  const isPlaying = usePlayerStore((state) => state.isPlaying)
  const coverBackgroundUrl = useMemo(() => normalizeImageUrl(currentTrack?.coverUrl, 192), [currentTrack?.coverUrl])

  return (
    <div className="auth-entry-player app-shell-reveal app-shell-reveal-player app-region-no-drag absolute bottom-10 left-1/2 z-100 flex -translate-x-1/2 items-center gap-3">
      <Link
        href="/player"
        scroll={false}
        aria-label="打开全屏播放器"
        className="player-control-button relative size-20 rounded-full p-1.5 shadow-app-cover transition hover:scale-105 focus:outline-none focus-visible:outline-none focus-visible:ring-0"
      >
        <span
          className={cn(
            'mini-player-cover block size-full rounded-full bg-cover bg-center p-1 shadow-app-cover',
            isPlaying && 'animate-[auralis-record-spin_14s_linear_infinite]',
            'hover:[animation-play-state:paused]',
          )}
          style={{
            backgroundImage: coverBackgroundUrl
              ? `url(${JSON.stringify(coverBackgroundUrl)})`
              : 'conic-gradient(from 140deg,#f8eee7,#e96b45,#3b1d22,#f1b283,#f8eee7)',
          }}
        >
          <span className="flex size-full items-center justify-center rounded-full bg-player-control-bg">
          </span>
        </span>
      </Link>
    </div>
  )
}
