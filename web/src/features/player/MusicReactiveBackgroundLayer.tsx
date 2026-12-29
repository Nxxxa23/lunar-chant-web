import { getImageProps } from 'next/image'
import { useEffect, useRef, useState, type CSSProperties, type MutableRefObject } from 'react'
import { normalizeImageUrl } from '@/shared/lib/imageCache'

type RgbColor = [number, number, number]

interface MusicReactiveBackgroundLayerProps {
  coverUrl: string | null
  audioAnalyser: AnalyserNode | null
  isPlaying: boolean
}

interface GlowOrbConfig {
  x: number
  y: number
  size: number
  aspect: number
  points: number
  blur: number
  alpha: number
  colorIndex: number
  phase: number
  speed: number
  bassSensitivity: number
  morphSensitivity: number
}

interface OrbPoint {
  x: number
  y: number
}

interface EnergySnapshot {
  bass: number
  treble: number
  total: number
}

const DEFAULT_PALETTE: RgbColor[] = [
  [232, 106, 67],
  [244, 181, 121],
  [98, 43, 48],
  [27, 34, 49],
  [238, 218, 188],
]

const PALETTE_LERP_SPEED = 0.055
const STATIC_ENERGY: EnergySnapshot = { bass: 0.16, treble: 0.12, total: 0.18 }
const DIAGNOSTIC_LOG_INTERVAL = 2000
const coverPaletteCache = new Map<string, RgbColor[]>()

export function MusicReactiveBackgroundLayer({ coverUrl, audioAnalyser, isPlaying }: MusicReactiveBackgroundLayerProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const frameRef = useRef<number | null>(null)
  const paletteFrameRef = useRef<number | null>(null)
  const frequencyDataRef = useRef<Uint8Array<ArrayBuffer> | null>(null)
  const lastDiagnosticLogRef = useRef(0)
  const lastMissingAnalyserLogRef = useRef(0)
  const currentPaletteRef = useRef<RgbColor[]>(DEFAULT_PALETTE)
  const targetPaletteRef = useRef<RgbColor[]>(DEFAULT_PALETTE)
  const isPlayingRef = useRef(isPlaying)
  const glowOrbsRef = useRef<GlowOrbConfig[]>([])
  const smoothedEnergyRef = useRef<EnergySnapshot>(STATIC_ENERGY)
  const hasDrawnSceneRef = useRef(false)
  const [palette, setPalette] = useState<RgbColor[]>(DEFAULT_PALETTE)
  const [layoutVersion, setLayoutVersion] = useState(0)

  useEffect(() => {
    isPlayingRef.current = isPlaying
  }, [isPlaying])

  useEffect(() => {
    let isCancelled = false

    if (glowOrbsRef.current.length === 0) {
      glowOrbsRef.current = createRandomGlowOrbs()
    }

    async function updatePalette() {
      const normalizedCoverUrl = normalizeImageUrl(coverUrl, 320)
      const nextPalette = normalizedCoverUrl ? await extractCoverPalette(normalizedCoverUrl) : null

      if (isCancelled) {
        return
      }

      glowOrbsRef.current = createRandomGlowOrbs()
      hasDrawnSceneRef.current = false
      const normalizedPalette = normalizePalette(nextPalette ?? DEFAULT_PALETTE)
      targetPaletteRef.current = normalizedPalette
      setPalette(normalizedPalette)
      setLayoutVersion((version) => version + 1)
      startStaticPaletteTransition(canvasRef, paletteFrameRef, currentPaletteRef, targetPaletteRef, glowOrbsRef, isPlayingRef)
    }

    void updatePalette()

    return () => {
      isCancelled = true
      stopAnimation(paletteFrameRef)
    }
  }, [coverUrl])

  useEffect(() => {
    const canvas = canvasRef.current
    const context = canvas?.getContext('2d') ?? null

    stopAnimation(frameRef)

    if (!canvas || !context || !isPlaying || !audioAnalyser) {
      if (!hasDrawnSceneRef.current) {
        drawStaticGlowOrbs(canvas, context, currentPaletteRef.current, glowOrbsRef.current)
        hasDrawnSceneRef.current = Boolean(canvas && context)
      }

      if (isPlaying && !audioAnalyser) {
        logMissingAnalyserOnce(lastMissingAnalyserLogRef)
      }

      return
    }

    const analyser = audioAnalyser

    frequencyDataRef.current = new Uint8Array(analyser.frequencyBinCount) as Uint8Array<ArrayBuffer>

    function render(time: number) {
      if (!canvas || !context || !frequencyDataRef.current) {
        return
      }

      resizeCanvas(canvas)
      currentPaletteRef.current = lerpPalette(currentPaletteRef.current, targetPaletteRef.current, PALETTE_LERP_SPEED)
      const nextEnergy = readAnalyserEnergy(analyser, frequencyDataRef.current)
      smoothedEnergyRef.current = smoothEnergy(smoothedEnergyRef.current, nextEnergy)
      logAnalyserSample(lastDiagnosticLogRef, analyser, frequencyDataRef.current, nextEnergy)

      drawGlowOrbScene({
        context,
        width: canvas.width,
        height: canvas.height,
        palette: currentPaletteRef.current,
        orbs: glowOrbsRef.current,
        energy: smoothedEnergyRef.current,
        time,
      })
      hasDrawnSceneRef.current = true

      frameRef.current = requestAnimationFrame(render)
    }

    frameRef.current = requestAnimationFrame(render)

    return () => {
      stopAnimation(frameRef)
    }
  }, [audioAnalyser, isPlaying, palette, layoutVersion])

  const brightestColor = rgbToCss(findBrightestColor(palette))
  const shadowColor = rgbToCss(findDarkestColor(palette))

  return (
    <div
      className="pointer-events-none absolute inset-0 overflow-hidden bg-app-bg transition-colors duration-1000"
      style={
        {
          '--music-bg-bright': brightestColor,
          '--music-bg-shadow': shadowColor,
        } as CSSProperties
      }
    >
      <div className="absolute inset-0 bg-[linear-gradient(135deg,color-mix(in_srgb,var(--music-bg-bright)_26%,#070504)_0%,color-mix(in_srgb,var(--music-bg-shadow)_44%,#111318)_56%,#050608_100%)] transition-[background] duration-1000 ease-out" />
      <canvas ref={canvasRef} className="absolute inset-0 size-full scale-105 opacity-85 saturate-125" />
      <div className="absolute inset-0 bg-[linear-gradient(to_bottom,rgba(0,0,0,0.04),rgba(0,0,0,0.34)),linear-gradient(90deg,rgba(0,0,0,0.42),transparent_30%,transparent_68%,rgba(0,0,0,0.46))]" />
    </div>
  )
}

function drawStaticGlowOrbs(
  canvas: HTMLCanvasElement | null,
  context: CanvasRenderingContext2D | null,
  palette: RgbColor[],
  orbs: GlowOrbConfig[],
) {
  if (!canvas || !context) {
    return
  }

  resizeCanvas(canvas)
  drawGlowOrbScene({
    context,
    width: canvas.width,
    height: canvas.height,
    palette,
    orbs,
    energy: STATIC_ENERGY,
    time: 0,
  })
}

function startStaticPaletteTransition(
  canvasRef: MutableRefObject<HTMLCanvasElement | null>,
  frameRef: MutableRefObject<number | null>,
  currentPaletteRef: MutableRefObject<RgbColor[]>,
  targetPaletteRef: MutableRefObject<RgbColor[]>,
  glowOrbsRef: MutableRefObject<GlowOrbConfig[]>,
  isPlayingRef: MutableRefObject<boolean>,
) {
  stopAnimation(frameRef)

  function render() {
    if (isPlayingRef.current) {
      return
    }

    const canvas = canvasRef.current
    const context = canvas?.getContext('2d') ?? null

    if (!canvas || !context) {
      return
    }

    currentPaletteRef.current = lerpPalette(currentPaletteRef.current, targetPaletteRef.current, 0.12)
    drawStaticGlowOrbs(canvas, context, currentPaletteRef.current, glowOrbsRef.current)

    if (!isPaletteClose(currentPaletteRef.current, targetPaletteRef.current)) {
      frameRef.current = requestAnimationFrame(render)
    }
  }

  frameRef.current = requestAnimationFrame(render)
}

function drawGlowOrbScene(options: {
  context: CanvasRenderingContext2D
  width: number
  height: number
  palette: RgbColor[]
  orbs: GlowOrbConfig[]
  energy: EnergySnapshot
  time: number
}) {
  const { context, width, height, palette, orbs, energy, time } = options
  const dpr = window.devicePixelRatio || 1

  context.clearRect(0, 0, width, height)
  context.save()
  context.globalCompositeOperation = 'screen'

  orbs.forEach((orb, index) => {
    const color = palette[orb.colorIndex] ?? DEFAULT_PALETTE[index] ?? DEFAULT_PALETTE[0]
    const phase = orb.phase + time * orb.speed
    const pulse = 1 + energy.bass * orb.bassSensitivity * 1.05
    const morph = 0.22 + energy.treble * orb.morphSensitivity * 0.95
    const alpha = clamp(orb.alpha + energy.total * 0.3, 0.16, 0.62)
    const centerX = width * orb.x
    const centerY = height * orb.y
    const radiusX = orb.size * 0.5 * orb.aspect * dpr * pulse
    const radiusY = orb.size * 0.5 * dpr * (0.82 + energy.bass * 0.22)

    context.save()
    context.filter = `blur(${orb.blur * dpr}px)`
    context.fillStyle = rgba(color, alpha)
    drawIrregularOrb({
      context,
      centerX,
      centerY,
      radiusX,
      radiusY,
      pointCount: orb.points,
      phase,
      morph,
      seed: index * 2.43,
    })
    context.restore()
  })

  context.restore()
}

function drawIrregularOrb(options: {
  context: CanvasRenderingContext2D
  centerX: number
  centerY: number
  radiusX: number
  radiusY: number
  pointCount: number
  phase: number
  morph: number
  seed: number
}) {
  const { context, centerX, centerY, radiusX, radiusY, pointCount, phase, morph, seed } = options
  const points: OrbPoint[] = []

  for (let index = 0; index < pointCount; index += 1) {
    const angle = (Math.PI * 2 * index) / pointCount
    const waveA = Math.sin(phase + seed + index * 1.41)
    const waveB = Math.cos(phase * 0.68 + seed * 0.7 + index * 2.17)
    const radialOffset = 1 + waveA * morph + waveB * morph * 0.38

    points.push({
      x: centerX + Math.cos(angle) * radiusX * radialOffset,
      y: centerY + Math.sin(angle) * radiusY * (1 + waveB * morph * 0.52),
    })
  }

  context.beginPath()
  context.moveTo(points[0].x, points[0].y)

  for (let index = 0; index < points.length; index += 1) {
    const previous = points[(index - 1 + points.length) % points.length]
    const current = points[index]
    const next = points[(index + 1) % points.length]
    const afterNext = points[(index + 2) % points.length]
    const controlOne = {
      x: current.x + (next.x - previous.x) / 6,
      y: current.y + (next.y - previous.y) / 6,
    }
    const controlTwo = {
      x: next.x - (afterNext.x - current.x) / 6,
      y: next.y - (afterNext.y - current.y) / 6,
    }

    context.bezierCurveTo(controlOne.x, controlOne.y, controlTwo.x, controlTwo.y, next.x, next.y)
  }

  context.closePath()
  context.fill()
}

function createRandomGlowOrbs(): GlowOrbConfig[] {
  const orbCount = randomInt(2, 4)

  return Array.from({ length: orbCount }, (_, index) => ({
    x: randomBetween(0.16, 0.84),
    y: randomBetween(0.14, 0.88),
    size: randomBetween(300, 620),
    aspect: randomBetween(0.76, 1.42),
    points: randomInt(9, 13),
    blur: randomBetween(28, 52),
    alpha: randomBetween(0.24, 0.42),
    colorIndex: index % DEFAULT_PALETTE.length,
    phase: randomBetween(0, Math.PI * 2),
    speed: randomBetween(0.00012, 0.00024),
    bassSensitivity: randomBetween(0.46, 0.9),
    morphSensitivity: randomBetween(0.42, 0.82),
  }))
}

function randomBetween(min: number, max: number) {
  return min + Math.random() * (max - min)
}

function randomInt(min: number, max: number) {
  return Math.floor(randomBetween(min, max + 1))
}

function paletteImageUrl(coverUrl: string) {
  // QQ音乐的专辑封面可以显示，但画布只能从同源缩略图读取像素。
  const match = /^https?:\/\/(y\.qq\.com|y\.gtimg\.cn)(\/music\/photo_new\/T002R[\w-]+\.jpg)(?:[?#].*)?$/.exec(coverUrl)
  if (!match) return coverUrl
  const src = `https://${match[1]}${match[2]}`
  return getImageProps({ src, alt: '', width: 64, height: 64 }).props.src
}

async function extractCoverPalette(coverUrl: string): Promise<RgbColor[] | null> {
  const cached = coverPaletteCache.get(coverUrl)
  if (cached) return cached

  try {
    const image = await loadImage(paletteImageUrl(coverUrl))
    const canvas = document.createElement('canvas')
    const context = canvas.getContext('2d', { willReadFrequently: true })

    if (!context) {
      return null
    }

    canvas.width = 64
    canvas.height = 64
    context.drawImage(image, 0, 0, canvas.width, canvas.height)

    const palette = pickDominantColors(context.getImageData(0, 0, canvas.width, canvas.height).data)
    coverPaletteCache.set(coverUrl, palette)
    return palette
  } catch {
    return null
  }
}

function pickDominantColors(pixels: Uint8ClampedArray): RgbColor[] {
  const buckets = new Map<string, { color: RgbColor; score: number; count: number }>()

  for (let index = 0; index < pixels.length; index += 16) {
    const alpha = pixels[index + 3]

    if (alpha < 180) {
      continue
    }

    const color: RgbColor = [pixels[index], pixels[index + 1], pixels[index + 2]]
    const [hue, saturation, lightness] = rgbToHsl(color)

    if (lightness < 0.1 || lightness > 0.92 || saturation < 0.12) {
      continue
    }

    const key = `${Math.round(hue / 16)}-${Math.round(saturation * 5)}-${Math.round(lightness * 5)}`
    const score = saturation * 1.8 + (1 - Math.abs(lightness - 0.54)) * 1.1
    const bucket = buckets.get(key)

    if (bucket) {
      bucket.color = averageColor(bucket.color, color, bucket.count)
      bucket.score += score
      bucket.count += 1
    } else {
      buckets.set(key, { color, score, count: 1 })
    }
  }

  return Array.from(buckets.values())
    .sort((a, b) => b.score - a.score)
    .map((bucket) => bucket.color)
    .slice(0, 5)
}

function getFrequencyEnergy(analyser: AnalyserNode, data: Uint8Array<ArrayBuffer>, minHz: number, maxHz: number) {
  const nyquist = analyser.context.sampleRate / 2
  const startIndex = Math.max(0, Math.floor((minHz / nyquist) * data.length))
  const endIndex = Math.min(data.length - 1, Math.ceil((maxHz / nyquist) * data.length))
  let total = 0
  let count = 0

  for (let index = startIndex; index <= endIndex; index += 1) {
    total += data[index]
    count += 1
  }

  return count > 0 ? total / count / 255 : 0
}

function readAnalyserEnergy(analyser: AnalyserNode, data: Uint8Array<ArrayBuffer>): EnergySnapshot {
  analyser.getByteFrequencyData(data)

  return {
    bass: amplifyEnergy(getFrequencyEnergy(analyser, data, 0, 100), 3.4, 0.62),
    treble: amplifyEnergy(getFrequencyEnergy(analyser, data, 100, 2000), 2.8, 0.72),
    total: amplifyEnergy(getFrequencyEnergy(analyser, data, 0, 2000), 2.6, 0.8),
  }
}

function smoothEnergy(current: EnergySnapshot, next: EnergySnapshot): EnergySnapshot {
  return {
    bass: lerp(current.bass, next.bass, next.bass > current.bass ? 0.42 : 0.16),
    treble: lerp(current.treble, next.treble, next.treble > current.treble ? 0.34 : 0.12),
    total: lerp(current.total, next.total, next.total > current.total ? 0.28 : 0.1),
  }
}

function logMissingAnalyserOnce(lastLogRef: MutableRefObject<number>) {
  const now = performance.now()

  if (now - lastLogRef.current < DIAGNOSTIC_LOG_INTERVAL) {
    return
  }

  lastLogRef.current = now
  console.info('[lunarchant:reactive-bg]', JSON.stringify({
    hasAudioAnalyser: false,
    isPlaying: true,
    reason: 'background is static because no real AnalyserNode is available',
  }))
}

function logAnalyserSample(
  lastLogRef: MutableRefObject<number>,
  analyser: AnalyserNode,
  data: Uint8Array<ArrayBuffer>,
  energy: EnergySnapshot,
) {
  const now = performance.now()

  if (now - lastLogRef.current < DIAGNOSTIC_LOG_INTERVAL) {
    return
  }

  let frequencyPeak = 0
  let frequencyNonZero = 0

  for (const value of data) {
    if (value > 0) {
      frequencyNonZero += 1
    }

    if (value > frequencyPeak) {
      frequencyPeak = value
    }
  }

  lastLogRef.current = now
  console.info('[lunarchant:reactive-bg]', JSON.stringify({
    hasAudioAnalyser: true,
    isPlaying: true,
    frequencyBinCount: analyser.frequencyBinCount,
    frequencyPeak,
    frequencyNonZero,
    bass: Number(energy.bass.toFixed(3)),
    treble: Number(energy.treble.toFixed(3)),
    total: Number(energy.total.toFixed(3)),
  }))
}

function amplifyEnergy(value: number, gain: number, curve: number) {
  return clamp(Math.pow(clamp(value * gain, 0, 1), curve), 0, 1)
}

function resizeCanvas(canvas: HTMLCanvasElement) {
  const rect = canvas.getBoundingClientRect()
  const dpr = window.devicePixelRatio || 1
  const width = Math.max(1, Math.floor(rect.width * dpr))
  const height = Math.max(1, Math.floor(rect.height * dpr))

  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width
    canvas.height = height
  }
}

function loadImage(src: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image()

    image.crossOrigin = 'anonymous'
    image.onload = () => resolve(image)
    image.onerror = reject
    image.src = src
  })
}

function normalizePalette(colors: RgbColor[]) {
  return [...colors, ...DEFAULT_PALETTE].slice(0, 5)
}

function lerpPalette(current: RgbColor[], target: RgbColor[], amount: number) {
  return normalizePalette(current).map((color, index) => lerpColor(color, target[index] ?? DEFAULT_PALETTE[index], amount))
}

function lerpColor(current: RgbColor, target: RgbColor, amount: number): RgbColor {
  return [
    Math.round(lerp(current[0], target[0], amount)),
    Math.round(lerp(current[1], target[1], amount)),
    Math.round(lerp(current[2], target[2], amount)),
  ]
}

function isPaletteClose(current: RgbColor[], target: RgbColor[]) {
  return current.every((color, index) => {
    const next = target[index] ?? DEFAULT_PALETTE[index]

    return Math.abs(color[0] - next[0]) + Math.abs(color[1] - next[1]) + Math.abs(color[2] - next[2]) < 4
  })
}

function findBrightestColor(colors: RgbColor[]) {
  return normalizePalette(colors).reduce((brightest, color) => (getLuminance(color) > getLuminance(brightest) ? color : brightest))
}

function findDarkestColor(colors: RgbColor[]) {
  return normalizePalette(colors).reduce((darkest, color) => (getLuminance(color) < getLuminance(darkest) ? color : darkest))
}

function getLuminance([red, green, blue]: RgbColor) {
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue
}

function rgbToCss([red, green, blue]: RgbColor) {
  return `rgb(${red}, ${green}, ${blue})`
}

function rgba([red, green, blue]: RgbColor, alpha: number) {
  return `rgba(${red}, ${green}, ${blue}, ${alpha})`
}

function averageColor(current: RgbColor, incoming: RgbColor, count: number): RgbColor {
  return [
    Math.round((current[0] * count + incoming[0]) / (count + 1)),
    Math.round((current[1] * count + incoming[1]) / (count + 1)),
    Math.round((current[2] * count + incoming[2]) / (count + 1)),
  ]
}

function rgbToHsl([red, green, blue]: RgbColor) {
  const r = red / 255
  const g = green / 255
  const b = blue / 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const lightness = (max + min) / 2

  if (max === min) {
    return [0, 0, lightness] as const
  }

  const delta = max - min
  const saturation = lightness > 0.5 ? delta / (2 - max - min) : delta / (max + min)
  let hue = 0

  if (max === r) {
    hue = (g - b) / delta + (g < b ? 6 : 0)
  } else if (max === g) {
    hue = (b - r) / delta + 2
  } else {
    hue = (r - g) / delta + 4
  }

  return [hue * 60, saturation, lightness] as const
}

function lerp(start: number, end: number, amount: number) {
  return start + (end - start) * amount
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

function stopAnimation(frameRef: MutableRefObject<number | null>) {
  if (frameRef.current !== null) {
    cancelAnimationFrame(frameRef.current)
    frameRef.current = null
  }
}
