'use client'

import { useLayoutEffect, useRef, type RefObject } from 'react'
import { saveUiStatePatch } from '@/features/auth/accountPreferenceActions'
import { accountStore, useAccountState } from '@/features/auth/useAccountState'

type PageScrollMemoryOptions = {
  deps?: Array<string | number | boolean | null | undefined>
  container?: 'self' | 'main'
}

const pendingPositions = new WeakMap<AbortSignal, Map<string, number>>()

export function usePageScrollMemory<T extends HTMLElement>(
  memoryKey: string,
  { deps = [], container = 'self' }: PageScrollMemoryOptions = {},
): RefObject<T | null> {
  const ref = useRef<T | null>(null)
  const { session, isHydrated, isSwitching, generation, playerData } = useAccountState()
  const id = session.activeAccount?.id
  const revision = session.revision
  const ready = isHydrated && !isSwitching && playerData !== null
  const depsKey = JSON.stringify(deps)

  useLayoutEffect(() => {
    if (!id || !ready || generation.aborted) return
    const element = container === 'main' ? ref.current?.closest('main') : ref.current
    // 收藏页在同一个主容器内按列表和歌曲详情分别保存位置。
    if (!element || (container === 'self' && memoryKey.split('?')[0] === 'page:/favorites')) return
    const scrollElement = element
    const scope = { accountId: id, revision }
    const pending = pendingPositions.get(generation) ?? new Map<string, number>()
    pendingPositions.set(generation, pending)
    const remote = accountStore.getState().playerData?.uiState.data?.scrollMemory
    let position = pending.get(memoryKey) ?? remote?.[memoryKey] ?? 0
    let restoring = true
    let frame = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    const start = performance.now()

    function restore() {
      if (generation.aborted || !restoring) return
      scrollElement.scrollTop = position
      if (Math.abs(scrollElement.scrollTop - position) > 2 && performance.now() - start < 2000) {
        frame = requestAnimationFrame(restore)
      } else {
        frame = requestAnimationFrame(() => { restoring = false })
      }
    }

    function save() {
      clearTimeout(timer)
      timer = undefined
      if (generation.aborted) return
      const value = position
      void saveUiStatePatch(scope, (current) => ({
        ...current, scrollMemory: { ...current.scrollMemory, [memoryKey]: value },
      })).then(() => {
        if (pending.get(memoryKey) === value) pending.delete(memoryKey)
      }, () => {})
    }

    function onScroll() {
      if (restoring || generation.aborted) return
      const top = Math.max(0, Math.floor(scrollElement.scrollTop))
      if (top === position) return
      position = top
      pending.set(memoryKey, top)
      clearTimeout(timer)
      timer = setTimeout(save, 250)
    }

    function stopRestoring() {
      restoring = false
      cancelAnimationFrame(frame)
    }

    restore()
    scrollElement.addEventListener('scroll', onScroll, { passive: true })
    scrollElement.addEventListener('wheel', stopRestoring, { passive: true })
    scrollElement.addEventListener('touchstart', stopRestoring, { passive: true })
    scrollElement.addEventListener('pointerdown', stopRestoring, { passive: true })
    return () => {
      stopRestoring()
      scrollElement.removeEventListener('scroll', onScroll)
      scrollElement.removeEventListener('wheel', stopRestoring)
      scrollElement.removeEventListener('touchstart', stopRestoring)
      scrollElement.removeEventListener('pointerdown', stopRestoring)
      if (timer !== undefined) save()
    }
  }, [id, revision, generation, ready, memoryKey, depsKey, container])

  return ref
}
