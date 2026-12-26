'use client'

import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { Loader2 } from 'lucide-react'
import { useAccountState } from '@/features/auth/useAccountState'
import { SiteTrackList } from '@/features/favorites/SiteTrackList'
import type { AccountContext, DiscoveryProvider, SearchResult, Track } from '@/shared/contracts'
import { getErrorMessage } from '@/shared/lib/error'
import { getMusicProviderLabel, isDiscoveryProvider } from '@/shared/lib/musicProvider'
import { Button } from '@/shared/ui/button'
import { searchTracks } from './searchApi'

export function searchUrl(provider: DiscoveryProvider, q: string) {
  return '/search?' + new URLSearchParams({ provider, q })
}

export function uniqueSongs(tracks: Track[]) {
  const seen = new Set<string>()
  return tracks.filter(({ id }) => {
    if (seen.has(id)) return false
    seen.add(id)
    return true
  })
}

type PageData = SearchResult & { cursors: string[] }
const recent = new WeakMap<AbortSignal, Map<string, PageData>>()
function cache(generation: AbortSignal, url: string, data: PageData) {
  const pages = recent.get(generation) ?? new Map<string, PageData>()
  pages.delete(url)
  pages.set(url, data)
  if (pages.size > 8) pages.delete(pages.keys().next().value!)
  recent.set(generation, pages)
}

export function rememberPreview(generation: AbortSignal, provider: DiscoveryProvider, q: string, result: SearchResult) {
  cache(generation, searchUrl(provider, q), { ...result, cursors: [] })
}

export function SearchResults() {
  const params = useSearchParams()
  const { session, generation } = useAccountState()
  const provider = params.get('provider')
  const q = params.get('q')?.trim() ?? ''
  if (!session.user) return null
  if (!q || q.length > 100 || !isDiscoveryProvider(provider)) {
    return <p role="alert" className="mx-auto max-w-6xl pt-10 text-app-muted">请在顶栏选择平台并输入搜索词。</p>
  }
  const url = searchUrl(provider, q)
  return <Results key={session.user.id + ':' + session.bindingRevision + ':' + url}
    account={{ accountId: session.user.id, revision: session.revision }} generation={generation}
    provider={provider} q={q} initial={recent.get(generation)?.get(url)} />
}

function Results({ account, generation, provider, q, initial }: {
  account: AccountContext
  generation: AbortSignal
  provider: DiscoveryProvider
  q: string
  initial?: PageData
}) {
  const marker = useRef<HTMLDivElement>(null)
  const [data, setData] = useState(initial)
  const [request, setRequest] = useState<{ cursor: string | null } | null>(initial ? null : { cursor: null })
  const [error, setError] = useState('')
  const { accountId, revision } = account
  useEffect(() => {
    if (!request) return
    const controller = new AbortController()
    const signal = AbortSignal.any([generation, controller.signal])
    const { cursor } = request
    void searchTracks({ accountId, revision }, { provider, q, limit: 20, cursor }, signal).then((result) => {
      if (signal.aborted) return
      const items = uniqueSongs([...(data?.items ?? []), ...result.items])
      const cursors = cursor ? [...(data?.cursors ?? []), cursor] : []
      const nextCursor = result.nextCursor && !cursors.includes(result.nextCursor) && items.length > (data?.items.length ?? 0)
        ? result.nextCursor : null
      const next = { items, nextCursor, cursors }
      cache(generation, searchUrl(provider, q), next)
      setData(next)
      setRequest(null)
    }, (error: unknown) => {
      if (signal.aborted) return
      setError(getErrorMessage(error, '搜索失败，请重试。', (cursor ? '加载更多' : '搜索') + getMusicProviderLabel(provider) + '歌曲'))
      setRequest(null)
    })
    return () => controller.abort()
  }, [request, provider, q, generation, accountId, revision, data])

  useEffect(() => {
    const element = marker.current
    const cursor = data?.nextCursor
    if (!element || !cursor || request || error) return
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setRequest({ cursor })
    }, { root: element.closest('main'), rootMargin: '160px 0px' })
    observer.observe(element)
    return () => observer.disconnect()
  }, [data, request, error])

  function retry() {
    setError('')
    setRequest({ cursor: data?.nextCursor ?? null })
  }
  return (
    <section className="mx-auto flex min-h-full w-full max-w-6xl flex-col pb-40 pt-4 sm:pt-10">
      <p className="text-xs uppercase tracking-[0.28em] text-app-muted">LunarChant Search</p>
      <h2 className="mt-3 break-all text-4xl font-semibold tracking-[-0.04em]">{q}</h2>
      <p className="mt-6 text-sm text-app-muted">{getMusicProviderLabel(provider)}{provider !== 'qq' && '音乐'} · 搜索结果</p>
      {!!data?.items.length && <SiteTrackList tracks={data.items} query="" />}
      <div ref={marker} className="mt-6 flex flex-wrap items-center justify-center gap-3 py-4 text-sm text-app-muted">
        {error ? <><p role="alert" className="min-w-0 break-words">{error}</p><Button size="sm" variant="subtle" onClick={retry}>重试</Button></> :
          request ? <p role="status" className="flex items-center gap-2"><Loader2 className="size-4 animate-spin" />正在加载…</p> :
          data?.nextCursor ? <Button variant="ghost" onClick={retry}>加载更多</Button> :
          <p role="status">{data?.items.length ? '已到末页' : '没有找到相关歌曲。'}</p>}
      </div>
    </section>
  )
}
