import { useEffect, useMemo, useRef } from 'react'
import type { SpectrumColorMode, SpectrumMotionMode } from '@/shared/types'
import { clamp, hexToRgb } from '../fullscreen-page/playerMath'

interface SpectrumProgressBarsProps {
  audioAnalyser: AnalyserNode | null
  color: string
  colorMode: SpectrumColorMode
  isPlaying: boolean
  maxHeightRatio: number
  motionMode: SpectrumMotionMode
  opacity: number
  trackId: string | null
}

export function SpectrumProgressBars({
  audioAnalyser,
  color,
  colorMode,
  isPlaying,
  maxHeightRatio,
  motionMode,
  opacity,
  trackId,
}: SpectrumProgressBarsProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const spectrumColor = useMemo(() => hexToRgb(color), [color])
  const smoothedHeightsRef = useRef<number[]>([])
  const frameCountRef = useRef(0)

  useEffect(() => {
    const canvas = canvasRef.current

    if (!canvas || !audioAnalyser || !isPlaying) {
      return
    }

    const analyser = audioAnalyser
    const context = canvas.getContext('2d')
    const frequencyData = new Uint8Array(analyser.frequencyBinCount)
    let animationFrameId = 0

    function render() {
      if (!context || !canvas) {
        return
      }

      const rect = canvas.getBoundingClientRect()
      const dpr = window.devicePixelRatio || 1
      canvas.width = Math.max(1, Math.floor(rect.width * dpr))
      canvas.height = Math.max(1, Math.floor(rect.height * dpr))
      context.setTransform(dpr, 0, 0, dpr, 0, 0)
      analyser.getByteFrequencyData(frequencyData)
      context.clearRect(0, 0, rect.width, rect.height)
      frameCountRef.current += 1

      const barCount = 60
      const barWidth = rect.width / barCount
      const smoothedHeights =
        smoothedHeightsRef.current.length === barCount ? smoothedHeightsRef.current : Array.from({ length: barCount }, () => 0)
      const time = performance.now() * 0.0018
      const maxColumnHeight = Math.max(10, (rect.height - 6) * clamp(maxHeightRatio, 0.2, 1))
      const revealLift = frameCountRef.current < 28 ? (1 - frameCountRef.current / 28) * 4.2 : 0

      for (let index = 0; index < barCount; index += 1) {
        const normalized = barCount <= 1 ? 0 : index / (barCount - 1)
        const centerDistance = Math.abs(normalized - 0.5) / 0.5
        const barPhase = (index % 7) * 0.44
        const archBoost = 1.08 - centerDistance * 0.06
        const stripePhase = motionMode === 'electronic' ? (index % 2 === 0 ? 1.24 : 0.78) : index % 2 === 0 ? 1.04 : 0.96
        const clusterPhase =
          motionMode === 'electronic'
            ? index % 4 === 0
              ? 1.28
              : index % 4 === 1
                ? 0.8
                : index % 4 === 2
                  ? 1.14
                  : 0.9
            : index % 3 === 0
              ? 1.06
              : index % 3 === 1
                ? 0.96
                : 1.02
        const breathingWave =
          motionMode === 'electronic'
            ? 0.86 + Math.sin(time * 4.8 + normalized * 18 + barPhase) * 0.26
            : 0.94 + Math.sin(time * 2.6 + normalized * 8 + barPhase) * 0.12
        const laneJitter =
          motionMode === 'electronic'
            ? 0.9 + Math.sin(time * 9.8 + index * 0.92) * 0.22 + Math.cos(time * 6.6 + index * 0.44) * 0.08
            : 0.96 + Math.sin(time * 4.6 + index * 0.58) * 0.08
        const value = clamp(
          getSpectrumBarValue(frequencyData, index, barCount, motionMode) * archBoost * stripePhase * clusterPhase * breathingWave * laneJitter,
          0.018,
          1,
        )
        const attack = motionMode === 'electronic' ? 0.34 : 0.18
        const release = motionMode === 'electronic' ? 0.76 : 0.84
        const previousHeight = smoothedHeights[index] ?? 0
        const smoothing = value > previousHeight ? attack : release
        const nextHeight = previousHeight * smoothing + value * (1 - smoothing)
        smoothedHeights[index] = nextHeight

        const height = Math.max(4, nextHeight * maxColumnHeight)
        const columnWidth = Math.max(2, barWidth * (motionMode === 'electronic' ? 0.72 : 0.84))
        const left = index * barWidth + (barWidth - columnWidth) / 2
        const waveTop =
          motionMode === 'electronic'
            ? Math.sin(time * 6.8 + normalized * 14 + barPhase) * 1.6
            : Math.sin(time * 3.1 + normalized * 7 + barPhase) * 0.8
        const top = rect.height - height - revealLift - Math.max(0, waveTop)
        const alpha =
          opacity *
          clamp(
            motionMode === 'electronic' ? 0.34 + nextHeight * 1.08 : 0.28 + nextHeight * 0.94,
            0.18,
            1,
          )
        const gradient = context.createLinearGradient(left, top, left, top + height)
        const barColor =
          colorMode === 'dynamic'
            ? getDynamicSpectrumColor(time, normalized, nextHeight)
            : getStaticSpectrumColor(spectrumColor, nextHeight)

        gradient.addColorStop(0, `rgba(${barColor.red}, ${barColor.green}, ${barColor.blue}, ${alpha})`)
        gradient.addColorStop(1, `rgba(${barColor.red}, ${barColor.green}, ${barColor.blue}, ${Math.max(0.08, alpha * 0.24)})`)
        context.fillStyle = gradient
        context.fillRect(left, top, columnWidth, height)

        const highlightHeight = Math.max(1.4, Math.min(6, height * 0.14))
        context.fillStyle = `rgba(255,255,255,${alpha * (0.12 + value * 0.1)})`
        context.fillRect(left, top, columnWidth, highlightHeight)
      }

      smoothedHeightsRef.current = smoothedHeights
      animationFrameId = window.requestAnimationFrame(render)
    }

    render()

    return () => {
      smoothedHeightsRef.current = []
      frameCountRef.current = 0
      window.cancelAnimationFrame(animationFrameId)
    }
  }, [audioAnalyser, colorMode, isPlaying, maxHeightRatio, motionMode, opacity, spectrumColor, trackId])

  return <canvas ref={canvasRef} className="pointer-events-none absolute inset-x-0 bottom-5 z-[2] h-15 w-full" />
}

function getSpectrumBarValue(frequencyData: Uint8Array, index: number, barCount: number, motionMode: SpectrumMotionMode) {
  const usefulRangeEnd = Math.max(28, Math.floor(frequencyData.length * 0.44))
  const normalized = barCount <= 1 ? 0 : index / (barCount - 1)
  const mappedStart = Math.pow(normalized, 1.62)
  const mappedEnd = Math.pow(Math.min(1, normalized + 1 / barCount), 1.62)
  const startIndex = Math.floor(mappedStart * usefulRangeEnd)
  const endIndex = Math.max(startIndex, Math.floor(mappedEnd * usefulRangeEnd))
  let total = 0
  let count = 0

  for (let sampleIndex = startIndex; sampleIndex <= endIndex; sampleIndex += 1) {
    total += frequencyData[sampleIndex] ?? 0
    count += 1
  }

  const averagedValue = count > 0 ? total / count / 255 : 0
  const currentValue = (frequencyData[startIndex] ?? 0) / 255
  const edgeValue = (frequencyData[endIndex] ?? 0) / 255
  const centerIndex = Math.floor((startIndex + endIndex) / 2)
  const centerValue = (frequencyData[centerIndex] ?? 0) / 255
  const peakValue = Math.max(currentValue, edgeValue, centerValue)
  const localContrast = Math.abs(peakValue - averagedValue)
  const impulseValue = Math.max(0, centerValue - (currentValue + edgeValue) / 2)
  const steppedPeak = Math.ceil(peakValue * 8) / 8
  const sculptedValue =
    motionMode === 'electronic'
      ? averagedValue * 0.18 + peakValue * 0.4 + steppedPeak * 0.18 + localContrast * 0.14 + impulseValue * 0.18
      : averagedValue * 0.68 + peakValue * 0.22 + localContrast * 0.08 + impulseValue * 0.02
  const widthBoost = 1.01 + normalized * (motionMode === 'electronic' ? 0.52 : 0.4)
  const softFloor = 0.016 + normalized * (motionMode === 'electronic' ? 0.026 : 0.02)

  return clamp(sculptedValue * widthBoost + softFloor, 0, 1)
}

function getStaticSpectrumColor(color: ReturnType<typeof hexToRgb>, height: number) {
  const brightness = 1.02 + height * 0.08

  return {
    red: clamp(Math.round(color.red * brightness), 0, 255),
    green: clamp(Math.round(color.green * brightness), 0, 255),
    blue: clamp(Math.round(color.blue * brightness), 0, 255),
  }
}

function getDynamicSpectrumColor(time: number, normalized: number, height: number) {
  const sweepHue = (normalized * 360 - time * 96) % 360
  const hue = sweepHue < 0 ? sweepHue + 360 : sweepHue
  const saturation = clamp(82 + height * 10, 76, 96)
  const lightness = clamp(56 + height * 16, 50, 76)

  return hslToRgb(hue, saturation, lightness)
}

function hslToRgb(hue: number, saturationPercent: number, lightnessPercent: number) {
  const saturation = clamp(saturationPercent / 100, 0, 1)
  const lightness = clamp(lightnessPercent / 100, 0, 1)
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation
  const huePrime = hue / 60
  const secondComponent = chroma * (1 - Math.abs((huePrime % 2) - 1))
  const match = lightness - chroma / 2
  let red = 0
  let green = 0
  let blue = 0

  if (huePrime >= 0 && huePrime < 1) {
    red = chroma
    green = secondComponent
  } else if (huePrime >= 1 && huePrime < 2) {
    red = secondComponent
    green = chroma
  } else if (huePrime >= 2 && huePrime < 3) {
    green = chroma
    blue = secondComponent
  } else if (huePrime >= 3 && huePrime < 4) {
    green = secondComponent
    blue = chroma
  } else if (huePrime >= 4 && huePrime < 5) {
    red = secondComponent
    blue = chroma
  } else {
    red = chroma
    blue = secondComponent
  }

  return {
    red: Math.round((red + match) * 255),
    green: Math.round((green + match) * 255),
    blue: Math.round((blue + match) * 255),
  }
}
