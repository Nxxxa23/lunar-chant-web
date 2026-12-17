import { useMemo, type PointerEvent } from 'react'
import { normalizeColorInput } from '@/shared/lib/color'
import { cn } from '@/shared/lib/utils'

interface ColorPickerProps {
  className?: string
  showValue?: boolean
  surfaceClassName?: string
  value: string
  variant?: 'large' | 'compact'
  onChange: (color: string) => void
}

interface HsvColor {
  h: number
  s: number
  v: number
}

export function ColorPicker({
  className,
  showValue = false,
  surfaceClassName,
  value,
  variant = 'large',
  onChange,
}: ColorPickerProps) {
  const hsv = useMemo(() => hexToHsv(value), [value])
  const pureHueColor = hsvToHex({ h: hsv.h, s: 1, v: 1 })
  const paletteHeightClass = variant === 'compact' ? 'h-40 rounded-app-xl' : 'h-56 rounded-app-2xl'
  const hueHeightClass = variant === 'compact' ? 'h-6' : 'h-7'
  const handleSizeClass = variant === 'compact' ? 'size-5' : 'size-6'

  function updateFromPalette(event: PointerEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect()
    const saturation = clamp((event.clientX - rect.left) / rect.width)
    const brightness = clamp(1 - (event.clientY - rect.top) / rect.height)

    onChange(hsvToHex({ h: hsv.h, s: saturation, v: brightness }))
  }

  function updateFromHue(event: PointerEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect()
    const hue = clamp((event.clientX - rect.left) / rect.width) * 360

    onChange(hsvToHex({ h: hue, s: hsv.s, v: hsv.v }))
  }

  return (
    <div className={cn(variant === 'compact' ? 'rounded-app-2xl border border-player-panel-border bg-player-control-bg p-3' : 'space-y-4', surfaceClassName, className)}>
      <div
        className={cn('relative w-full cursor-crosshair touch-none overflow-hidden shadow-app-panel', paletteHeightClass)}
        style={{
          background: `linear-gradient(180deg, transparent, #000), linear-gradient(90deg, #fff, ${pureHueColor})`,
        }}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId)
          updateFromPalette(event)
        }}
        onPointerMove={(event) => {
          if (event.buttons !== 1) {
            return
          }

          updateFromPalette(event)
        }}
      >
        <span
          className={cn('pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_8px_24px_rgba(0,0,0,0.45)] ring-1 ring-black/40', handleSizeClass)}
          style={{
            left: `${hsv.s * 100}%`,
            top: `${(1 - hsv.v) * 100}%`,
            backgroundColor: value,
          }}
        />
      </div>

      <div
        className={cn('relative cursor-ew-resize touch-none rounded-app-pill border border-app-border', variant === 'compact' && 'mt-3 border-white/12', hueHeightClass)}
        style={{ background: 'linear-gradient(90deg,#ff0000,#ffff00,#00ff00,#00ffff,#0000ff,#ff00ff,#ff0000)' }}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId)
          updateFromHue(event)
        }}
        onPointerMove={(event) => {
          if (event.buttons !== 1) {
            return
          }

          updateFromHue(event)
        }}
      >
        <span
          className={cn('pointer-events-none absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_8px_20px_rgba(0,0,0,0.38)] ring-1 ring-black/30', handleSizeClass)}
          style={{
            left: `${(hsv.h / 360) * 100}%`,
            backgroundColor: pureHueColor,
          }}
        />
      </div>

      {showValue ? (
        <span className="mt-3 flex items-center justify-between rounded-app-xl bg-player-panel-surface px-3 py-2">
          <span className="text-xs text-player-panel-muted">颜色值</span>
          <span className="font-mono text-xs uppercase text-player-panel-text">{value}</span>
        </span>
      ) : null}
    </div>
  )
}

function hexToHsv(hex: string): HsvColor {
  const normalized = normalizeColorInput(hex) ?? '#ffffff'
  const red = Number.parseInt(normalized.slice(1, 3), 16) / 255
  const green = Number.parseInt(normalized.slice(3, 5), 16) / 255
  const blue = Number.parseInt(normalized.slice(5, 7), 16) / 255
  const max = Math.max(red, green, blue)
  const min = Math.min(red, green, blue)
  const delta = max - min
  const value = max
  const saturation = max === 0 ? 0 : delta / max
  let hue = 0

  if (delta !== 0) {
    if (max === red) {
      hue = ((green - blue) / delta) % 6
    } else if (max === green) {
      hue = (blue - red) / delta + 2
    } else {
      hue = (red - green) / delta + 4
    }
  }

  return {
    h: (hue * 60 + 360) % 360,
    s: saturation,
    v: value,
  }
}

function hsvToHex({ h, s, v }: HsvColor) {
  const chroma = v * s
  const x = chroma * (1 - Math.abs(((h / 60) % 2) - 1))
  const match = v - chroma
  const [red, green, blue] =
    h < 60
      ? [chroma, x, 0]
      : h < 120
        ? [x, chroma, 0]
        : h < 180
          ? [0, chroma, x]
          : h < 240
            ? [0, x, chroma]
            : h < 300
              ? [x, 0, chroma]
              : [chroma, 0, x]

  return `#${[red, green, blue]
    .map((channel) =>
      Math.round((channel + match) * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`
}

function clamp(value: number) {
  return Math.min(Math.max(value, 0), 1)
}
