'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { useAccountState } from '@/features/auth/useAccountState'
import type { AccountContext, DiscoveryProvider, HistoryPage, HistorySummary } from '@/shared/contracts'
import { getErrorMessage } from '@/shared/lib/error'
import { mergeHistory, readHistorySummary, readRecentHistory } from './historyApi'

type Timeline = { generation: AbortSignal; page: HistoryPage | null; error: string | null }
type Statistics = { generation: AbortSignal; provider: DiscoveryProvider; summary: HistorySummary | null; error: string | null }

export function useListeningHistory(account: AccountContext | null, provider: DiscoveryProvider) {
  const { session, generation, isHydrated, isSwitching } = useAccountState()
  const id = isHydrated && !isSwitching && session.user?.id === account?.accountId &&
    session.revision === account?.revision ? account?.accountId : undefined
  const revision = account?.revision
  const scope = useMemo(() => id && revision !== undefined ? { accountId: id, revision } : null, [id, revision])
  const [timeline, setTimeline] = useState<Timeline | null>(null)
  const [stats, setStats] = useState<Statistics | null>(null)
  const [recentVersion, refreshRecent] = useState(0)
  const [summaryVersion, refreshStats] = useState(0)
  const [more, setMore] = useState<{ generation: AbortSignal; error: string | null } | null>(null)
  const moreRequest = useRef<AbortController | null>(null)
  const current = scope && timeline?.generation === generation ? timeline : null
  const totals = scope && stats?.generation === generation ? stats : null
  const page = current?.page
  const paging = scope && more?.generation === generation ? more : null

  useEffect(() => {
    if (!scope) return
    function reload(event: Event) {
      if (event.type === 'focus' || (event as CustomEvent).detail?.first) refreshRecent((n) => n + 1)
      refreshStats((n) => n + 1)
    }
    window.addEventListener('focus', reload)
    window.addEventListener('lunarchant:history-updated', reload)
    return () => {
      window.removeEventListener('focus', reload)
      window.removeEventListener('lunarchant:history-updated', reload)
      moreRequest.current?.abort()
      moreRequest.current = null
    }
  }, [scope, generation])

  useEffect(() => {
    if (!scope) return
    const controller = new AbortController()
    const signal = AbortSignal.any([generation, controller.signal])
    void readRecentHistory(scope, signal).then((page) => {
      if (signal.aborted) return
      setTimeline((old) => ({
        generation, page: mergeHistory(old?.generation === generation ? old.page : null, page), error: null,
      }))
    }).catch((failure) => {
      if (!signal.aborted) setTimeline((old) => ({
        generation, page: old?.generation === generation ? old.page : null,
        error: getErrorMessage(failure, '播放记录加载失败，请稍后重试。'),
      }))
    })
    return () => controller.abort()
  }, [scope, generation, recentVersion])

  useEffect(() => {
    if (!scope) return
    const controller = new AbortController()
    const signal = AbortSignal.any([generation, controller.signal])
    void readHistorySummary(scope, provider, signal).then((summary) => {
      if (!signal.aborted) setStats({ generation, provider, summary, error: null })
    }).catch((failure) => {
      if (!signal.aborted) setStats((old) => ({
        generation, provider,
        summary: old?.generation !== generation || !old.summary ? null :
          old.provider === provider ? old.summary : { ...old.summary, topTracks: [] },
        error: getErrorMessage(failure, '听歌统计加载失败，请稍后重试。'),
      }))
    })
    return () => controller.abort()
  }, [scope, generation, provider, summaryVersion])

  function loadMore() {
    if (!scope || !page?.nextCursor || moreRequest.current || generation.aborted) return
    const cursor = page.nextCursor
    const controller = new AbortController()
    moreRequest.current = controller
    setMore({ generation, error: null })
    const signal = AbortSignal.any([generation, controller.signal])
    void readRecentHistory(scope, signal, cursor).then((next) => {
      if (signal.aborted) return
      setTimeline((old) => old?.generation === generation && old.page?.nextCursor === cursor
        ? { ...old, page: mergeHistory(old.page, next, true) } : old)
      setMore(null)
    }).catch((failure) => {
      if (!signal.aborted) setMore({ generation, error: getErrorMessage(failure, '更多播放记录加载失败。') })
    }).finally(() => {
      if (moreRequest.current === controller) moreRequest.current = null
    })
  }

  const summary = totals?.summary && totals.provider !== provider ? { ...totals.summary, topTracks: [] } : totals?.summary
  const error = paging?.error ?? current?.error ?? (totals?.provider === provider ? totals.error : null)
  return {
    data: page || summary ? { recent: page?.items ?? [], summary: summary ?? undefined } : null,
    error,
    retry() {
      if (paging?.error) loadMore()
      if (current?.error) refreshRecent((n) => n + 1)
      if (totals?.error) refreshStats((n) => n + 1)
    },
    hasMore: !!page?.nextCursor,
    loadMore,
    loadingMore: !!paging && !paging.error,
    loading: !!scope && !error && (!current || totals?.provider !== provider),
  }
}
