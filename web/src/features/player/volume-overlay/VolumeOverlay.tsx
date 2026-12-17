import { Volume2 } from 'lucide-react'
import { cn } from '@/shared/lib/utils'

interface VolumeOverlayProps {
  isOpen: boolean
  volume: number
}

export function VolumeOverlay({ isOpen, volume }: VolumeOverlayProps) {
  const volumePercent = Math.round(volume * 100)

  return (
    <aside
      className={cn(
        'app-region-no-drag fixed right-8 top-1/2 z-[90] flex -translate-y-1/2 flex-col items-center gap-3 rounded-app-pill border border-player-panel-border bg-player-panel-bg px-4 py-5 text-player-panel-text shadow-app-cover backdrop-blur-app-panel transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]',
        isOpen ? 'translate-x-0 opacity-100' : 'pointer-events-none translate-x-24 opacity-0',
      )}
      aria-hidden={!isOpen}
    >
      <Volume2 className="size-5 text-white drop-shadow-[0_1px_8px_rgba(255,255,255,0.34)]" />
      <div className="relative h-36 w-2 overflow-hidden rounded-app-pill bg-white/18 ring-1 ring-white/18">
        <span
          className="absolute bottom-0 left-0 right-0 rounded-app-pill bg-white shadow-[0_0_18px_rgba(255,255,255,0.34)] transition-[height] duration-150"
          style={{ height: `${volumePercent}%` }}
        />
      </div>
      <span className="w-10 text-center text-xs font-semibold tabular-nums text-white/70">{volumePercent}%</span>
    </aside>
  )
}
