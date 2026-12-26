'use client'

import { useLayoutEffect, useRef, type RefObject } from 'react'
import { saveUiStatePatch } from '@/features/auth/accountPreferenceActions'
import { accountStore, useAccountState } from '@/features/auth/useAccountState'

type PageScrollMemoryOptions = {
  container?: 'self' | 'main'
}

const pendingPositions = new WeakMap<AbortSignal, Map<string, number>>()

export function usePageScrollMemory<T extends HTMLElement>(
  pageKey: string | null,
  { container = 'self' }: PageScrollMemoryOptions = {},
): RefObject<T | null> {
  const ref = useRef<T | null>(null)
  const { session, isHydrated, isSwitching, generation, playerData } = useAccountState()
  const initial = session.accounts.find((item) => item.provider !== 'qq' && item.authorizationStatus === 'AUTHORIZED') ??
    session.accounts.find((item) => item.provider !== 'qq')
  const recommendation = playerData?.uiState.data?.recommendProvider ?? initial?.provider ?? 'netease'
  const scrollKey = pageKey === 'page:/' ? 'page:/?provider=' + recommendation : pageKey
  const id = session.user?.id
  const revision = session.revision
  const ready = isHydrated && !isSwitching && playerData !== null

  useLayoutEffect(() => {
    if (!scrollKey || !id || !ready || generation.aborted) return
    const memoryKey = scrollKey
    const element = container === 'main' ? ref.current?.closest('main') : ref.current
    // 歌单页在同一个主容器内按列表和歌曲详情分别保存位置。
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
      if (Math.abs(scrollElement.scrollTop - position) > 2 && performance.now() - start < 8000) {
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
        ...current, scrollMemory: Object.fromEntries([
          ...Object.entries(current.scrollMemory).filter(([key]) => key !== memoryKey).slice(-199),
          [memoryKey, value],
        ]),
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

    if (memoryKey === 'page:/profile' && window.location.hash === '#music-accounts') stopRestoring()
    else restore()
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
  }, [id, revision, generation, ready, scrollKey, container])

  return ref
}
