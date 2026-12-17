import { useEffect, useRef, useState } from 'react'

const COVER_ROTATION_DEGREES_PER_SECOND = 6

export function useCoverRotation(trackId: string | null, shouldSpin: boolean) {
  const coverRotationFrameRef = useRef<number | null>(null)
  const coverRotationLastTimeRef = useRef<number | null>(null)
  const coverRotationRef = useRef(0)
  const [rotation, setRotation] = useState<{ trackId: string | null; degrees: number } | null>(null)

  useEffect(() => {
    coverRotationRef.current = 0
    coverRotationLastTimeRef.current = null
  }, [trackId])

  useEffect(() => {
    if (!shouldSpin) {
      if (coverRotationFrameRef.current) {
        window.cancelAnimationFrame(coverRotationFrameRef.current)
        coverRotationFrameRef.current = null
      }

      coverRotationLastTimeRef.current = null
      return
    }

    function rotateCover(timestamp: number) {
      const lastTimestamp = coverRotationLastTimeRef.current ?? timestamp
      const deltaSeconds = Math.max(0, (timestamp - lastTimestamp) / 1000)

      coverRotationLastTimeRef.current = timestamp
      coverRotationRef.current = (coverRotationRef.current + deltaSeconds * COVER_ROTATION_DEGREES_PER_SECOND) % 360
      setRotation({ trackId, degrees: coverRotationRef.current })
      coverRotationFrameRef.current = window.requestAnimationFrame(rotateCover)
    }

    coverRotationFrameRef.current = window.requestAnimationFrame(rotateCover)

    return () => {
      if (coverRotationFrameRef.current) {
        window.cancelAnimationFrame(coverRotationFrameRef.current)
        coverRotationFrameRef.current = null
      }
    }
  }, [shouldSpin, trackId])

  return rotation?.trackId === trackId ? rotation.degrees : 0
}
