import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject, type WheelEvent } from 'react'
import type { AccountContext } from '@/shared/contracts'
import type { TimedLyricLine, Track } from '@/shared/types'
import { loadTrackLyricsForSession } from '../playerLyricsApi'
import { useAccountState } from '@/features/auth/useAccountState'
import { usePlayerStore } from '../playerStore'
import { ApiError } from '@/shared/api/browser'

const USER_SCROLL_RESUME_DELAY = 3000
const LYRIC_EDGE_PADDING = 80

interface UseFullscreenLyricsOptions {
  audioElement: HTMLAudioElement | null
  currentSession: AccountContext | null
  currentTime: number
  lyricFontFamily: string
  lyricFontSize: number
  lyricLineHeight: number
  lyricSyncOffsetMs: number
  onPlay: () => void
  onSeek: (time: number) => void
  track: Track | null
}

export function useFullscreenLyrics({
  audioElement,
  currentSession,
  currentTime,
  lyricFontFamily,
  lyricFontSize,
  lyricLineHeight,
  lyricSyncOffsetMs,
  onPlay,
  onSeek,
  track,
}: UseFullscreenLyricsOptions) {
  const resumeAutoScrollTimer = useRef<number | null>(null)
  const lyricViewportRef = useRef<HTMLElement | null>(null)
  const lyricLineElementsRef = useRef<Array<HTMLDivElement | null>>([])
  const [loaded, setLoaded] = useState<{ key: string; lyrics: TimedLyricLine[]; error?: string } | null>(null)
  const [retry, setRetry] = useState(0)
  const binding = useAccountState().session.accounts.find((item) => item.provider === track?.source)
  const key = currentSession && track && binding?.authorizationStatus === 'AUTHORIZED'
    ? [currentSession.accountId, currentSession.revision, binding.id, binding.credentialVersion, track.id].join(':') : null
  const isLoadingLyrics = Boolean(key && loaded?.key !== key)
  const lyrics = useMemo(() => loaded && loaded.key === key ? loaded.lyrics : [], [loaded, key])
  const lyricsError = loaded?.key === key ? loaded.error : undefined
  const [manualScrollOffset, setManualScrollOffset] = useState(0)
  const [isUserScrollingLyrics, setIsUserScrollingLyrics] = useState(false)
  const [lyricViewportHeight, setLyricViewportHeight] = useState(0)
  const [lyricRenderTime, setLyricRenderTime] = useState(0)
  const [measuredLyricLineHeights, setMeasuredLyricLineHeights] = useState<number[]>([])

  useEffect(() => {
    if (!key) return
    const controller = new AbortController()
    void loadTrackLyricsForSession(track, currentSession, controller.signal).then(
      (lyrics) => ({ lyrics }),
      (error: unknown) => ({ lyrics: [], error: error instanceof ApiError ? error.message : '歌词加载失败，请重试。' }),
    ).then((result) => {
      if (!controller.signal.aborted) {
        if (resumeAutoScrollTimer.current) window.clearTimeout(resumeAutoScrollTimer.current)
        setLoaded({ key, ...result })
        setManualScrollOffset(0)
        setIsUserScrollingLyrics(false)
      }
    })
    return () => controller.abort()
  }, [currentSession, track, key, retry])

  useEffect(() => {
    return () => {
      if (resumeAutoScrollTimer.current) {
        window.clearTimeout(resumeAutoScrollTimer.current)
      }
    }
  }, [])

  useEffect(() => {
    const lyricViewport = lyricViewportRef.current

    if (!lyricViewport) {
      return
    }

    const lyricViewportElement = lyricViewport

    function updateLyricViewportHeight() {
      setLyricViewportHeight(lyricViewportElement.clientHeight)
    }

    updateLyricViewportHeight()

    const resizeObserver = new ResizeObserver(updateLyricViewportHeight)
    resizeObserver.observe(lyricViewportElement)

    return () => resizeObserver.disconnect()
  }, [])

  useEffect(() => {
    let animationFrameId = 0

    // 全屏歌词需要更细的高亮跟随，用 requestAnimationFrame 读取 audio 当前时间。
    function syncLyricRenderTime() {
      setLyricRenderTime(audioElement?.currentTime ?? usePlayerStore.getState().currentTime)
      animationFrameId = window.requestAnimationFrame(syncLyricRenderTime)
    }

    syncLyricRenderTime()

    return () => window.cancelAnimationFrame(animationFrameId)
  }, [audioElement])

  const displayedLyrics = useMemo(
    () => (lyrics.length > 0 ? lyrics : createFallbackLyrics(track?.title, isLoadingLyrics, lyricsError)),
    [track?.title, isLoadingLyrics, lyrics, lyricsError],
  )

  useLayoutEffect(() => {
    lyricLineElementsRef.current = lyricLineElementsRef.current.slice(0, displayedLyrics.length)
  }, [displayedLyrics.length])

  const activeLyricIndex = useMemo(() => {
    if (lyrics.length === 0) {
      return -1
    }

    const renderTime = (lyricRenderTime || currentTime) + lyricSyncOffsetMs / 1000
    if (renderTime < lyrics[0].time) return 0

    for (let index = 0; index < lyrics.length; index += 1) {
      const line = lyrics[index]
      const nextLine = lyrics[index + 1]
      const wordEndTime = line.words?.length ? line.words[line.words.length - 1].end : null
      const lineEndTime = wordEndTime ?? (line.duration ? line.time + line.duration : nextLine?.time ?? Number.POSITIVE_INFINITY)
      const switchTime = line.words?.length ? lineEndTime : Math.max(line.time, (nextLine?.time ?? lineEndTime) - 0.12)

      if (renderTime < switchTime) {
        return index
      }
    }

    return lyrics.length - 1
  }, [currentTime, lyricRenderTime, lyrics, lyricSyncOffsetMs])

  useLayoutEffect(() => {
    let animationFrameId = 0

    // 歌词字体/行高可配置，必须测量真实 DOM 高度，自动滚动才能把当前行放到视觉中心。
    function measureLyricLines() {
      window.cancelAnimationFrame(animationFrameId)
      animationFrameId = window.requestAnimationFrame(() => {
        const nextHeights = displayedLyrics.map((_, index) => {
          const element = lyricLineElementsRef.current[index]
          return element ? Math.ceil(element.getBoundingClientRect().height) : 0
        })

        setMeasuredLyricLineHeights((previousHeights) => {
          if (previousHeights.length === nextHeights.length && previousHeights.every((height, index) => Math.abs(height - nextHeights[index]) < 1)) {
            return previousHeights
          }

          return nextHeights
        })
      })
    }

    const resizeObserver = new ResizeObserver(measureLyricLines)

    lyricLineElementsRef.current.slice(0, displayedLyrics.length).forEach((element) => {
      if (element) {
        resizeObserver.observe(element)
      }
    })

    measureLyricLines()

    return () => {
      window.cancelAnimationFrame(animationFrameId)
      resizeObserver.disconnect()
    }
  }, [activeLyricIndex, displayedLyrics, isUserScrollingLyrics, lyricFontFamily, lyricFontSize, lyricLineHeight])

  const safeActiveIndex = activeLyricIndex >= 0 ? activeLyricIndex : 0
  const fallbackLyricLineHeight = getFallbackLyricLineHeight(lyricFontSize, lyricLineHeight)
  const lyricLineHeights = useMemo(
    () =>
      displayedLyrics.map((_, index) => {
        const measuredHeight = measuredLyricLineHeights[index]
        return measuredHeight && measuredHeight > 0 ? measuredHeight : fallbackLyricLineHeight
      }),
    [displayedLyrics, fallbackLyricLineHeight, measuredLyricLineHeights],
  )
  const lyricLineOffsets = useMemo(() => getLyricLineOffsets(lyricLineHeights), [lyricLineHeights])
  const activeLyricHeight = lyricLineHeights[safeActiveIndex] ?? fallbackLyricLineHeight
  const activeLyricTop = lyricLineOffsets[safeActiveIndex] ?? 0
  const lyricCenterOffset = Math.max(0, lyricViewportHeight / 2 - activeLyricHeight / 2)
  const lyricGuideCenterY = Math.max(0, lyricViewportHeight / 2)
  const autoTranslateY = lyricCenterOffset - LYRIC_EDGE_PADDING - activeLyricTop
  const lyricTranslateY = isUserScrollingLyrics ? autoTranslateY + manualScrollOffset : autoTranslateY
  const previewLyricIndex = getLyricIndexAtOffset(
    lyricLineHeights,
    lyricLineOffsets,
    lyricGuideCenterY - lyricTranslateY - LYRIC_EDGE_PADDING,
  )
  const previewLyric = displayedLyrics[previewLyricIndex]

  function handleLyricWheel(event: WheelEvent<HTMLElement>) {
    event.preventDefault()
    pauseLyricAutoScroll()
    setManualScrollOffset((offset) =>
      clamp(
        offset - event.deltaY,
        getMinManualOffset(lyricLineOffsets, safeActiveIndex),
        getMaxManualOffset(lyricLineOffsets, safeActiveIndex),
      ),
    )
  }

  function pauseLyricAutoScroll() {
    // 用户滚动歌词时先允许手动预览，延迟后再恢复自动跟随当前播放行。
    setIsUserScrollingLyrics(true)

    if (resumeAutoScrollTimer.current) {
      window.clearTimeout(resumeAutoScrollTimer.current)
    }

    resumeAutoScrollTimer.current = window.setTimeout(() => {
      setIsUserScrollingLyrics(false)
      setManualScrollOffset(0)
    }, USER_SCROLL_RESUME_DELAY)
  }

  function handleJumpToPreviewLyric() {
    if (!previewLyric || lyrics.length === 0) {
      return
    }

    onSeek(previewLyric.time)
    onPlay()
    setIsUserScrollingLyrics(false)
    setManualScrollOffset(0)
  }

  return {
    activeLyricIndex,
    currentTime: lyricRenderTime || currentTime,
    displayedLyrics,
    handleJumpToPreviewLyric,
    handleLyricWheel,
    isUserScrollingLyrics,
    lyricGuideCenterY,
    lyricLineElementsRef: lyricLineElementsRef as MutableRefObject<Array<HTMLDivElement | null>>,
    lyricTranslateY,
    lyrics,
    lyricsError,
    retryLyrics() {
      setLoaded(null)
      setRetry((value) => value + 1)
    },
    previewLyric,
    previewLyricIndex,
    viewportRef: lyricViewportRef,
  }
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

function createFallbackLyrics(title?: string, isLoadingLyrics = false, error?: string): TimedLyricLine[] {
  if (isLoadingLyrics) {
    return [
      { time: 0, text: '正在加载歌词...' },
      { time: 8, text: '当获取到 LRC 歌词后，LunarChant 会自动跟随当前播放进度。' },
    ]
  }

  return [
    { time: 0, text: title ? `正在播放：${title}` : '暂未选择歌曲' },
    ...(title ? [{ time: 8, text: error ?? '音乐平台暂无这首歌的歌词。' }] : []),
  ]
}

function getFallbackLyricLineHeight(lyricFontSize: number, lyricLineGap: number) {
  return Math.ceil(lyricFontSize * 1.24 + lyricLineGap)
}

function getLyricLineOffsets(lineHeights: number[]) {
  const offsets: number[] = []
  let nextOffset = 0

  lineHeights.forEach((lineHeight) => {
    offsets.push(nextOffset)
    nextOffset += lineHeight
  })

  return offsets
}

function getLyricIndexAtOffset(lineHeights: number[], lineOffsets: number[], targetOffset: number) {
  if (lineHeights.length === 0) {
    return 0
  }

  let closestIndex = 0
  let closestDistance = Number.POSITIVE_INFINITY

  lineHeights.forEach((lineHeight, index) => {
    const lineCenter = (lineOffsets[index] ?? 0) + lineHeight / 2
    const distance = Math.abs(lineCenter - targetOffset)

    if (distance < closestDistance) {
      closestDistance = distance
      closestIndex = index
    }
  })

  return closestIndex
}

function getMinManualOffset(lineOffsets: number[], activeIndex: number) {
  const activeTop = lineOffsets[activeIndex] ?? 0
  const lastTop = lineOffsets[lineOffsets.length - 1] ?? 0

  return Math.min(0, activeTop - lastTop)
}

function getMaxManualOffset(lineOffsets: number[], activeIndex: number) {
  return Math.max(0, lineOffsets[activeIndex] ?? 0)
}
