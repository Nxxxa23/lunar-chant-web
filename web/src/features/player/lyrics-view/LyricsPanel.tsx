import { useRef, type CSSProperties, type MutableRefObject } from 'react'
import { Play } from 'lucide-react'
import type { LyricAssistMode, LyricFontFamily, LyricMotionMode } from '@/shared/types'
import { Button } from '@/shared/ui/button'
import type { TimedLyricLine } from '@/shared/types'
import { clamp } from '../fullscreen-page/playerMath'

interface LyricsPanelProps {
  activeLyricIndex: number
  currentTime: number
  displayedLyrics: TimedLyricLine[]
  isUserScrollingLyrics: boolean
  lyricActiveColor: string
  lyricColor: string
  customBackground: boolean
  lyricFontFamily: LyricFontFamily
  lyricFontSize: number
  lyricGuideCenterY: number
  lyricLineGap: number
  lyricLineRefs: MutableRefObject<Array<HTMLDivElement | null>>
  lyricMotionMode: LyricMotionMode
  lyricRippleEnabled: boolean
  lyricSyncOffsetMs: number
  lyricTranslateY: number
  lyrics: TimedLyricLine[]
  lyricsError?: string
  onRetryLyrics: () => void
  lyricAssistMode: LyricAssistMode
  onJumpToPreviewLyric: () => void
  onScrollLyrics: (deltaY: number) => void
  previewLyric?: TimedLyricLine
  previewLyricIndex: number
  viewportRef: MutableRefObject<HTMLElement | null>
}

export function LyricsPanel({
  activeLyricIndex,
  currentTime,
  displayedLyrics,
  isUserScrollingLyrics,
  lyricActiveColor,
  lyricColor,
  customBackground,
  lyricFontFamily,
  lyricFontSize,
  lyricGuideCenterY,
  lyricLineGap,
  lyricLineRefs,
  lyricMotionMode,
  lyricRippleEnabled,
  lyricSyncOffsetMs,
  lyricTranslateY,
  lyrics,
  lyricsError,
  onRetryLyrics,
  onJumpToPreviewLyric,
  onScrollLyrics,
  previewLyric,
  previewLyricIndex,
  lyricAssistMode,
  viewportRef,
}: LyricsPanelProps) {
  const dragY = useRef(0)
  const pop = lyricMotionMode === 'pop' && lyrics.length > 0 && !isUserScrollingLyrics
  return (
    <section
      ref={viewportRef}
      aria-label="歌词"
      onWheel={(event) => onScrollLyrics(event.deltaY)}
      onPointerDown={(event) => {
        if (!event.isPrimary || event.button !== 0 || !lyrics.length || (event.target as Element).closest('button')) return
        dragY.current = event.clientY
        event.currentTarget.setPointerCapture(event.pointerId)
      }}
      onPointerMove={(event) => {
        if (!event.isPrimary || !event.currentTarget.hasPointerCapture(event.pointerId)) return
        onScrollLyrics(dragY.current - event.clientY)
        dragY.current = event.clientY
      }}
      className={`app-region-no-drag touch-pan-x relative z-30 h-full min-h-0 cursor-default select-none px-2 md:px-6 ${pop ? 'overflow-visible' : 'overflow-hidden'}`}
    >
      {lyricsError ? (
        <Button className="player-control-button pointer-events-auto relative z-10" variant="ghost" onClick={onRetryLyrics}>重试歌词</Button>
      ) : null}
      <div
        className={isUserScrollingLyrics ? 'pointer-events-auto space-y-0 transition-transform duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]' : 'pointer-events-auto space-y-0 transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]'}
        style={{
          paddingBottom: 80,
          paddingTop: 80,
          transform: `translateY(${lyricTranslateY}px)`,
        }}
      >
        {displayedLyrics.map((line, index) => {
          const isActive = lyrics.length > 0 && index === activeLyricIndex
          const isPreview = isUserScrollingLyrics && index === previewLyricIndex
          const isInactivePopLine = pop && !isActive
          const assistText = lyricMotionMode === 'pop' ? null : getLyricAssistText(line, lyricAssistMode)

          return (
            <div
              key={`${line.time}-${line.text}-${index}`}
              ref={(element) => {
                lyricLineRefs.current[index] = element
              }}
              className={
                isActive
                  ? 'flex flex-col justify-center translate-x-0 font-semibold opacity-100 transition-all duration-300'
                  : isPreview
                    ? 'flex flex-col justify-center translate-x-0 opacity-95 transition-all duration-300'
                    : `flex flex-col justify-center translate-x-3 transition-all duration-300 ${customBackground ? '' : 'opacity-45'}`
              }
              style={{
                color: isActive || isPreview ? lyricActiveColor : lyricColor,
                fontFamily: getLyricFontFamilyValue(lyricFontFamily),
                fontSize: isActive ? lyricFontSize : Math.max(18, lyricFontSize - 6),
                paddingBottom: lyricLineGap / 2,
                paddingTop: lyricLineGap / 2,
                visibility: isInactivePopLine ? 'hidden' : undefined,
              }}
            >
              <p className="break-words bg-transparent leading-[1.24]">
                {isInactivePopLine ? (
                  <span aria-hidden="true">&nbsp;</span>
                ) : isActive && pop ? (
                  <PopTimedLyricText
                    activeColor={lyricActiveColor}
                    color={lyricColor}
                    currentTime={currentTime}
                    rippleEnabled={lyricRippleEnabled}
                    line={line}
                    syncOffsetMs={lyricSyncOffsetMs}
                  />
                ) : isActive && line.words?.length ? (
                  <WordTimedLyricText
                    activeColor={lyricActiveColor}
                    color={lyricColor}
                    currentTime={currentTime}
                    line={line}
                    syncOffsetMs={lyricSyncOffsetMs}
                  />
                ) : (
                  line.text
                )}
              </p>
              {assistText ? (
                <p
                  className={`mt-2 break-words bg-transparent font-normal leading-[1.28] ${customBackground ? '' : 'opacity-70'}`}
                  style={{
                    color: lyricColor,
                    fontSize: Math.max(13, Math.round((isActive ? lyricFontSize : Math.max(18, lyricFontSize - 6)) * 0.58)),
                  }}
                >
                  {assistText}
                </p>
              ) : null}
            </div>
          )
        })}
      </div>

      {isUserScrollingLyrics ? (
        <>
          <div
            className="pointer-events-none absolute left-0 right-16 z-20 flex -translate-y-1/2 items-center gap-4"
            style={{ top: lyricGuideCenterY }}
          >
            <span className="h-px flex-1 bg-player-panel-border shadow-[0_0_18px_rgba(0,0,0,0.16)]" />
            <span className="rounded-app-pill border border-player-panel-border bg-player-control-bg px-3 py-1 text-[11px] text-player-panel-muted backdrop-blur-app-panel">
              {formatDuration(previewLyric?.time ?? 0)}
            </span>
            <span className="h-px flex-1 bg-player-panel-border shadow-[0_0_18px_rgba(0,0,0,0.16)]" />
          </div>
          <Button
            type="button"
            variant="ghost"
            className="pointer-events-auto absolute right-1 z-30 size-10 -translate-y-1/2 rounded-full border-transparent bg-player-action-bg text-player-action-text shadow-none ring-0 backdrop-blur-0 hover:bg-player-action-bg-hover disabled:bg-player-control-disabled-bg disabled:text-player-control-disabled-text [&_svg]:stroke-current"
            style={{ top: lyricGuideCenterY }}
            aria-label="跳转到当前预览歌词"
            disabled={lyrics.length === 0}
            onClick={onJumpToPreviewLyric}
          >
            <Play className="size-4 fill-current" />
          </Button>
        </>
      ) : null}
    </section>
  )
}

function getLyricAssistText(line: TimedLyricLine, mode: LyricAssistMode) {
  if (mode === 'translation') {
    return line.translation
  }

  if (mode === 'romanization') {
    return line.romanization
  }

  return null
}

function WordTimedLyricText({
  activeColor,
  color,
  currentTime,
  line,
  syncOffsetMs,
}: {
  activeColor: string
  color: string
  currentTime: number
  line: TimedLyricLine
  syncOffsetMs: number
}) {
  const words = line.words ?? []

  if (words.length === 0) {
    return line.text
  }

  const visualTime = currentTime + syncOffsetMs / 1000

  return (
    <span className="whitespace-pre-wrap bg-transparent">
      {words.map((word, index) => {
        const duration = Math.max(0.001, word.end - word.start)
        const rawProgress = clamp((visualTime - word.start) / duration, 0, 1)
        const easedProgress = rawProgress < 1 ? 1 - Math.pow(1 - rawProgress, 1.12) : 1
        const highlightProgress = visualTime >= word.end ? 100 : Math.round(easedProgress * 1000) / 10

        return (
          <span
            key={`${word.text}-${word.start}-${index}`}
            style={{
              backgroundImage: `linear-gradient(90deg, ${activeColor} 0%, ${activeColor} ${highlightProgress}%, ${color} ${highlightProgress}%, ${color} 100%)`,
              WebkitBackgroundClip: 'text',
              backgroundClip: 'text',
              color: 'transparent',
            }}
          >
            {word.text}
          </span>
        )
      })}
    </span>
  )
}

interface PopLyricToken {
  text: string
  start: number
  end: number
  rotate: number
  enterX: number
  enterY: number
  settledX: number
  settledY: number
  settledRotate: number
}

function PopTimedLyricText({
  activeColor,
  color,
  currentTime,
  rippleEnabled,
  line,
  syncOffsetMs,
}: {
  activeColor: string
  color: string
  currentTime: number
  rippleEnabled: boolean
  line: TimedLyricLine
  syncOffsetMs: number
}) {
  const tokens = getPopLyricTokens(line)

  if (tokens.length === 0) {
    return line.text
  }

  const visualTime = currentTime + syncOffsetMs / 1000
  const rowEndTime = tokens[tokens.length - 1]?.end ?? line.time
  const rowExitStartTime = rowEndTime - 0.18
  const rowExitProgress = clamp((visualTime - rowExitStartTime) / 0.18, 0, 1)
  const rowStyle: CSSProperties = {
    opacity: 1 - rowExitProgress,
    transform: `translate3d(0, ${-26 * rowExitProgress}px, 0) scale(${1 - rowExitProgress * 0.08})`,
    filter: rowExitProgress > 0 ? `blur(${rowExitProgress * 6}px)` : undefined,
    transition: 'filter 80ms linear',
  }

  return (
    <span className="inline-block bg-transparent" style={rowStyle}>
      {tokens.map((token, index) => {
        const tokenDuration = Math.max(0.001, token.end - token.start)
        const enterDuration = clamp(tokenDuration * 0.72, 0.18, 0.42)
        const enterProgress = clamp((visualTime - token.start) / enterDuration, 0, 1)
        const settledProgress = clamp((visualTime - token.end) / 0.16, 0, 0.46) * (1 - rowExitProgress)
        const rippleProgress = clamp((visualTime - token.start) / 0.46, 0, 1)
        const easedEnter = easeOutBack(enterProgress)
        const opacity = enterProgress <= 0 ? 0 : 1 - rowExitProgress
        const isCurrentToken = visualTime >= token.start && visualTime < token.end
        const exitSpreadX = rowExitProgress * (-14 + seededUnit(`${line.text}:${index}:exit-x`) * 28)
        const exitSpreadY = rowExitProgress * (-12 + seededUnit(`${line.text}:${index}:exit-y`) * 18)
        const exitSpreadRotate = rowExitProgress * (-10 + seededUnit(`${line.text}:${index}:exit-r`) * 20)
        const floatX = (settledProgress > 0 || rowExitProgress > 0) ? Math.sin(visualTime * 1.35 + index * 1.7) * (1.5 + rowExitProgress * 3.2) : 0
        const floatY = (settledProgress > 0 || rowExitProgress > 0) ? Math.cos(visualTime * 1.6 + index * 1.2) * (2.4 + rowExitProgress * 4.5) : 0
        const translateX = token.enterX * (1 - easedEnter) + token.settledX * easedEnter + floatX + exitSpreadX
        const translateY = token.enterY * (1 - easedEnter) + token.settledY * easedEnter + floatY + exitSpreadY
        const rotate = token.rotate * (1 - easedEnter) + token.settledRotate * easedEnter + exitSpreadRotate
        const popOvershoot = Math.sin(enterProgress * Math.PI) * (1 - settledProgress)
        const scale = enterProgress <= 0 ? 0.76 : 0.82 + easedEnter * 0.18 + popOvershoot * 0.18
        const glowAlpha = clamp((1 - settledProgress) * enterProgress * (1 - rowExitProgress), 0, 1)
        const rippleAlpha = clamp((1 - rippleProgress) * enterProgress * (1 - rowExitProgress), 0, 1)

        return (
          <span
            key={`${token.text}-${token.start}-${index}`}
            className="relative isolate inline-block whitespace-pre bg-transparent will-change-transform"
            style={{
              color: isCurrentToken ? activeColor : color,
              opacity,
              paddingInline: '0.1em',
              textShadow:
                glowAlpha > 0
                  ? [
                      `0 0 1px ${colorWithAlpha(activeColor, 0.9 * glowAlpha)}`,
                      `0 0 ${10 + glowAlpha * 8}px ${colorWithAlpha(activeColor, 0.58 * glowAlpha)}`,
                      `0 0 ${28 + glowAlpha * 22}px ${colorWithAlpha(activeColor, 0.36 * glowAlpha)}`,
                    ].join(', ')
                  : undefined,
              transform: `translate3d(${translateX}px, ${translateY}px, 0) rotate(${rotate}deg) scale(${scale})`,
            }}
          >
            {rippleEnabled && rippleAlpha > 0 ? (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute left-1/2 top-1/2 -z-10 rounded-full"
                style={{
                  backgroundColor: 'transparent',
                  border: `2px solid ${colorWithAlpha(activeColor, 0.9 * rippleAlpha)}`,
                  boxShadow: `0 0 10px ${colorWithAlpha(activeColor, 0.56 * rippleAlpha)}`,
                  height: '1em',
                  opacity: rippleAlpha,
                  transform: `translate(-50%, -50%) scale(${0.32 + rippleProgress * 4.68})`,
                  width: '1em',
                }}
              />
            ) : null}
            {token.text}
          </span>
        )
      })}
    </span>
  )
}

function getPopLyricTokens(line: TimedLyricLine): PopLyricToken[] {
  if (line.words?.length) {
    return line.words.map((word, index) => createPopLyricToken(word.text, word.start, word.end, line.text, index))
  }

  const rawTokens = splitFallbackLyricTokens(line.text)
  const duration = Math.max(0.001, line.duration ?? 2.4)
  const step = duration / Math.max(1, rawTokens.filter((token) => token.trim()).length)
  let timedIndex = 0

  return rawTokens.map((token, index) => {
    if (!token.trim()) {
      return createPopLyricToken(token, line.time + timedIndex * step, line.time + timedIndex * step + step * 0.2, line.text, index)
    }

    const start = line.time + timedIndex * step
    timedIndex += 1

    return createPopLyricToken(token, start, start + step, line.text, index)
  })
}

function splitFallbackLyricTokens(text: string) {
  if (containsCjkText(text)) {
    return Array.from(text)
  }

  return text.match(/\S+\s*/g) ?? [text]
}

function containsCjkText(text: string) {
  return /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(text)
}

function createPopLyricToken(text: string, start: number, end: number, seed: string, index: number): PopLyricToken {
  const first = seededUnit(`${seed}:${index}:a`)
  const second = seededUnit(`${seed}:${index}:b`)
  const third = seededUnit(`${seed}:${index}:c`)

  return {
    text,
    start,
    end,
    rotate: -22 + first * 44,
    enterX: -20 + second * 40,
    enterY: -18 + third * 42,
    settledX: -8 + seededUnit(`${seed}:${index}:d`) * 16,
    settledY: -6 + seededUnit(`${seed}:${index}:e`) * 12,
    settledRotate: -8 + seededUnit(`${seed}:${index}:f`) * 16,
  }
}

function seededUnit(value: string) {
  let hash = 2166136261

  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }

  return (hash >>> 0) / 4294967295
}

function easeOutBack(value: number) {
  const overshoot = 1.58
  const shifted = value - 1

  return 1 + (overshoot + 1) * shifted * shifted * shifted + overshoot * shifted * shifted
}

function colorWithAlpha(color: string, alpha: number) {
  const safeAlpha = clamp(alpha, 0, 1)

  if (/^#[0-9a-fA-F]{6}$/.test(color)) {
    const red = Number.parseInt(color.slice(1, 3), 16)
    const green = Number.parseInt(color.slice(3, 5), 16)
    const blue = Number.parseInt(color.slice(5, 7), 16)

    return `rgba(${red}, ${green}, ${blue}, ${safeAlpha})`
  }

  return color
}

function getLyricFontFamilyValue(fontFamily: LyricFontFamily) {
  const fontFamilyMap: Record<LyricFontFamily, string> = {
    default: '"Microsoft YaHei UI", "PingFang SC", "Noto Sans SC", sans-serif',
    serif: '"Noto Serif SC", "Songti SC", SimSun, serif',
    rounded: '"Microsoft JhengHei UI", "PingFang SC", "Microsoft YaHei UI", sans-serif',
    mono: '"Cascadia Mono", "JetBrains Mono", Consolas, monospace',
    elegant: '"LXGW WenKai", KaiTi, STKaiti, cursive',
  }

  return fontFamilyMap[fontFamily]
}

function formatDuration(totalSeconds: number) {
  if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) {
    return '00:00'
  }

  const minutes = Math.floor(totalSeconds / 60)
  const seconds = Math.floor(totalSeconds % 60)

  return `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`
}
