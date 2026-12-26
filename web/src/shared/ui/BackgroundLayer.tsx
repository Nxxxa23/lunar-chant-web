import { useState, ViewTransition } from 'react'
import Image from 'next/image'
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
  showMoon?: boolean
}

export function BackgroundLayer({ config = defaultBackground, showMoon = false }: BackgroundLayerProps) {
  const assetKey = JSON.stringify([config.mode, config.imagePath, config.videoPath])
  return <BackgroundAsset key={assetKey} config={config} showMoon={showMoon} />
}

function BackgroundAsset({ config, showMoon }: { config: AppBackgroundConfig; showMoon: boolean }) {
  const [hasAssetError, setHasAssetError] = useState(false)
  const objectFit = config.fit === 'fill' ? 'fill' : config.fit
  const imageSrc = config.mode === 'image' && !hasAssetError ? config.imagePath : null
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
      ) : imageSrc ? (
        <Image
          fill
          unoptimized
          loading="eager"
          src={imageSrc}
          alt=""
          onError={() => setHasAssetError(true)}
          style={{
            objectFit,
            opacity: config.opacity,
            filter: `blur(${config.blur}px)`,
          }}
        />
      ) : (
        <>
          <DefaultBackground />
          {showMoon ? (
            <ViewTransition name="entry-moon" default="none" share={{ default: 'none', 'auth-enter': 'auth-entry-moon' }}>
              <Image
                alt=""
                className="app-background-moon"
                loading="eager"
                height={2560}
                sizes="(max-width: 860px) 560px, (max-width: 1625px) 65vw, 1056px"
                src="/auth-moon.webp"
                width={2560}
              />
            </ViewTransition>
          ) : null}
        </>
      )}

      {(imageSrc || shouldShowVideo) && (
        <div className="absolute inset-0" style={{ background: 'var(--custom-background-overlay, rgba(7, 10, 16, 0.83))' }} />
      )}
    </div>
  )
}

function DefaultBackground() {
  return (
    <div className="h-full w-full bg-[radial-gradient(circle_at_18%_16%,var(--background-glow),transparent_30%),radial-gradient(circle_at_78%_30%,rgba(255,255,255,0.08),transparent_34%),linear-gradient(135deg,var(--color-bg),var(--color-bg-soft)_54%,var(--background-end,var(--color-panel-strong)))]" />
  )
}
