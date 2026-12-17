import { useState } from 'react'
import type { AppBackgroundConfig } from '../types'

const defaultBackground: AppBackgroundConfig = {
  mode: 'default',
  videoPath: null,
  imagePath: null,
  opacity: 0.42,
  blur: 0,
  fit: 'cover',
  playback: 'loop',
}

interface BackgroundLayerProps {
  config?: AppBackgroundConfig
}

export function BackgroundLayer({ config = defaultBackground }: BackgroundLayerProps) {
  const assetKey = JSON.stringify([config.mode, config.imagePath, config.videoPath])
  return <BackgroundAsset key={assetKey} config={config} />
}

function BackgroundAsset({ config }: { config: AppBackgroundConfig }) {
  const [hasAssetError, setHasAssetError] = useState(false)
  const objectFit = config.fit === 'fill' ? 'fill' : config.fit
  const shouldShowImage = config.mode === 'image' && config.imagePath && !hasAssetError
  const shouldShowVideo = config.mode === 'video' && config.videoPath && !hasAssetError

  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden">
      {shouldShowVideo ? (
        <video
          className="h-full w-full"
          src={config.videoPath ?? undefined}
          autoPlay={config.playback === 'loop'}
          muted
          loop={config.playback === 'loop'}
          playsInline
          onError={() => setHasAssetError(true)}
          style={{
            objectFit,
            opacity: config.opacity,
            filter: `blur(${config.blur}px)`,
          }}
        />
      ) : shouldShowImage ? (
        <img
          className="h-full w-full"
          src={config.imagePath ?? undefined}
          alt=""
          onError={() => setHasAssetError(true)}
          style={{
            objectFit,
            opacity: config.opacity,
            filter: `blur(${config.blur}px)`,
          }}
        />
      ) : (
        <DefaultBackground />
      )}

      <div className="absolute inset-0 bg-black/[var(--background-overlay-opacity)]" />
    </div>
  )
}

function DefaultBackground() {
  return (
    <div className="h-full w-full bg-[radial-gradient(circle_at_18%_16%,var(--color-accent-soft),transparent_30%),radial-gradient(circle_at_78%_30%,rgba(255,255,255,0.08),transparent_34%),linear-gradient(135deg,var(--color-bg),var(--color-bg-soft)_54%,var(--color-panel-strong))]" />
  )
}
