import { useEffect, useRef, type MutableRefObject } from 'react'
import { usePlayerStore } from '../playerStore'
import { clamp, getSafeDuration } from './playerMath'

const KEYBOARD_SEEK_STEP = 5
const KEYBOARD_SEEK_HOLD_INTERVAL = 140
const KEYBOARD_VOLUME_STEP = 0.05

interface UsePlayerKeyboardShortcutsOptions {
  isPageExitingRef: MutableRefObject<boolean>
  onExitFullScreen: () => void
  onShowVolumeOverlay: () => void
  onTogglePlay: () => void
}

export function usePlayerKeyboardShortcuts({
  isPageExitingRef,
  onExitFullScreen,
  onShowVolumeOverlay,
  onTogglePlay,
}: UsePlayerKeyboardShortcutsOptions) {
  const keyboardSeekTimer = useRef<number | null>(null)
  const keyboardSeekDirection = useRef<-1 | 1 | null>(null)

  useEffect(() => {
    // 长按左右方向键使用定时器连续 seek，keyup/窗口失焦时必须清理，避免松手后还在跳进度。
    function seekByKeyboard(direction: -1 | 1) {
      const playerState = usePlayerStore.getState()
      const maxDuration = getSafeDuration(playerState.duration, playerState.currentTrack?.duration)
      const nextTime = playerState.currentTime + direction * KEYBOARD_SEEK_STEP

      playerState.seek(maxDuration > 0 ? clamp(nextTime, 0, maxDuration) : Math.max(0, nextTime))
    }

    function startKeyboardSeek(direction: -1 | 1) {
      if (keyboardSeekDirection.current === direction && keyboardSeekTimer.current) {
        return
      }

      clearKeyboardSeekTimer(keyboardSeekTimer, keyboardSeekDirection)
      keyboardSeekDirection.current = direction
      keyboardSeekTimer.current = window.setInterval(() => seekByKeyboard(direction), KEYBOARD_SEEK_HOLD_INTERVAL)
    }

    function adjustVolumeByKeyboard(direction: -1 | 1) {
      const nextVolume = clamp(usePlayerStore.getState().volume + direction * KEYBOARD_VOLUME_STEP, 0, 1)
      usePlayerStore.getState().setVolume(nextVolume)
      onShowVolumeOverlay()
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || document.querySelector('dialog[open]') || isPageExitingRef.current || shouldIgnorePlayerKeyboardEvent(event.target)) {
        return
      }

      if (event.key === 'Escape') {
        event.preventDefault()
        onExitFullScreen()
        return
      }

      if (event.code === 'Space' && event.target instanceof HTMLElement && event.target.closest('button,a,[role=button]')) return
      if (event.code === 'Space') {
        event.preventDefault()
        if (!event.repeat) {
          onTogglePlay()
        }
        return
      }

      if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
        event.preventDefault()
        adjustVolumeByKeyboard(event.key === 'ArrowUp' ? 1 : -1)
        return
      }

      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') {
        return
      }

      event.preventDefault()

      if (!event.repeat) {
        const direction = event.key === 'ArrowRight' ? 1 : -1
        seekByKeyboard(direction)
        startKeyboardSeek(direction)
      }
    }

    function handleKeyUp(event: KeyboardEvent) {
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        clearKeyboardSeekTimer(keyboardSeekTimer, keyboardSeekDirection)
      }
    }

    function handleWindowBlur() {
      clearKeyboardSeekTimer(keyboardSeekTimer, keyboardSeekDirection)
    }

    window.addEventListener('keydown', handleKeyDown)
    window.addEventListener('keyup', handleKeyUp)
    window.addEventListener('blur', handleWindowBlur)

    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('keyup', handleKeyUp)
      window.removeEventListener('blur', handleWindowBlur)
      clearKeyboardSeekTimer(keyboardSeekTimer, keyboardSeekDirection)
    }
  }, [isPageExitingRef, onExitFullScreen, onShowVolumeOverlay, onTogglePlay])
}

function shouldIgnorePlayerKeyboardEvent(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) {
    return false
  }

  return Boolean(
    target.closest('input, textarea, select, [contenteditable="true"], [data-ignore-player-shortcuts="true"]'),
  )
}

// 所有退出路径都复用这个清理函数，确保按键状态不会跨页面残留。
function clearKeyboardSeekTimer(
  timerRef: MutableRefObject<number | null>,
  directionRef: MutableRefObject<-1 | 1 | null>,
) {
  if (timerRef.current) {
    window.clearInterval(timerRef.current)
    timerRef.current = null
  }

  directionRef.current = null
}
