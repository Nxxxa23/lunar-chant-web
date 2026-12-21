import { useCallback, useEffect, useRef, useState } from 'react'

const VOLUME_OVERLAY_HIDE_DELAY = 1100

export function useVolumeOverlay() {
  const volumeOverlayTimer = useRef<number | null>(null)
  const [isVolumeOverlayOpen, setIsVolumeOverlayOpen] = useState(false)

  const showVolumeOverlayTemporarily = useCallback(() => {
    setIsVolumeOverlayOpen(true)

    if (volumeOverlayTimer.current) {
      window.clearTimeout(volumeOverlayTimer.current)
    }

    volumeOverlayTimer.current = window.setTimeout(() => {
      setIsVolumeOverlayOpen(false)
      volumeOverlayTimer.current = null
    }, VOLUME_OVERLAY_HIDE_DELAY)
  }, [])

  useEffect(() => {
    return () => {
      if (volumeOverlayTimer.current) {
        window.clearTimeout(volumeOverlayTimer.current)
      }
    }
  }, [])

  return {
    isVolumeOverlayOpen,
    setIsVolumeOverlayOpen,
    showVolumeOverlayTemporarily,
  }
}
