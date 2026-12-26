import { useCallback, useLayoutEffect, useRef, useState } from 'react'

const PLAYER_EXIT_NAVIGATION_DELAY_MS = 300

interface UseFullScreenPlayerExitOptions {
  exit: () => void
  onExitStart: () => void
}

export function useFullScreenPlayerExit({ exit, onExitStart }: UseFullScreenPlayerExitOptions) {
  const exitNavigationTimer = useRef<number | null>(null)
  const isPageExitingRef = useRef(false)
  const [isPageEntered, setIsPageEntered] = useState(false)
  const [isPageExiting, setIsPageExiting] = useState(false)

  // 退出只允许触发一次：先关闭浮层/清焦点，再等退出动画结束后导航，避免透明遮罩卡住页面点击。
  const handleExitFullScreen = useCallback(() => {
    if (isPageExitingRef.current) {
      return
    }

    isPageExitingRef.current = true
    setIsPageExiting(true)
    onExitStart()

    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur()
    }

    exitNavigationTimer.current = window.setTimeout(() => {
      exitNavigationTimer.current = null
      exit()
    }, PLAYER_EXIT_NAVIGATION_DELAY_MS)
  }, [exit, onExitStart])

  const handleExitInteraction = useCallback(
    (event: { preventDefault: () => void; stopPropagation: () => void }) => {
      event.preventDefault()
      event.stopPropagation()
      handleExitFullScreen()
    },
    [handleExitFullScreen],
  )

  useLayoutEffect(() => {
    const animationFrameId = window.requestAnimationFrame(() => setIsPageEntered(true))

    return () => {
      window.cancelAnimationFrame(animationFrameId)
      if (exitNavigationTimer.current !== null) {
        window.clearTimeout(exitNavigationTimer.current)
        exitNavigationTimer.current = null
      }
      // Next.js 隐藏路由时会保留组件状态，重新打开播放器前需要重置动画。
      isPageExitingRef.current = false
      setIsPageExiting(false)
      setIsPageEntered(false)
    }
  }, [])

  return {
    handleExitFullScreen,
    handleExitInteraction,
    isPageEntered,
    isPageExiting,
    isPageExitingRef,
  }
}
