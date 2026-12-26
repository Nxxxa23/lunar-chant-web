'use client'

import { useEffect, useRef, useState } from 'react'
import { Clock3, Loader2, Search, X } from 'lucide-react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { saveUiStatePatch } from '@/features/auth/accountPreferenceActions'
import { getAccountContext, useAccountState } from '@/features/auth/useAccountState'
import { usePlayerActions } from '@/features/player/usePlayerActions'
import { getSearchHistory, deleteSearch, recordSearch, searchTracks } from '@/features/search/searchApi'
import { rememberPreview, searchUrl, uniqueSongs } from '@/features/search/SearchResults'
import { notify } from '@/shared/api/notice'
import type { AccountContext, DiscoveryProvider, SearchResult } from '@/shared/contracts'
import { getErrorMessage } from '@/shared/lib/error'
import { getMusicProviderLabel, isDiscoveryProvider } from '@/shared/lib/musicProvider'
import { toViewTrack } from '@/shared/lib/trackContract'
import { Button } from '@/shared/ui/button'
import { PlatformSelector } from '@/shared/ui/PlatformSelector'
import { TrackListRow } from '@/shared/ui/TrackListRow'

function saveProvider(account: AccountContext, provider: DiscoveryProvider) {
  void saveUiStatePatch(account, (current) => ({ ...current, searchProvider: provider })).catch(() => {})
}

export function AppSearchBar() {
  const { session, playerData, accountDataError } = useAccountState()
  const params = useSearchParams()
  const resultsPage = usePathname() === '/search'
  const q = resultsPage ? params.get('q')?.trim() ?? '' : ''
  const source = resultsPage ? params.get('provider') : null
  const routeProvider = isDiscoveryProvider(source) ? source : undefined
  useEffect(() => {
    const account = getAccountContext()
    if (routeProvider && account) saveProvider(account, routeProvider)
  }, [routeProvider, session.user?.id])
  if (!session.user || (!playerData && !accountDataError)) return null
  return (
    <SearchBox key={JSON.stringify([session.user.id, session.bindingRevision, resultsPage, q, routeProvider])}
      account={{ accountId: session.user.id, revision: session.revision }}
      initial={routeProvider ?? playerData?.uiState.data?.searchProvider ?? 'netease'} routeQuery={resultsPage ? q : null} />
  )
}

function SearchBox({ account, initial, routeQuery }: {
  account: AccountContext
  initial: DiscoveryProvider
  routeQuery: string | null
}) {
  const { generation } = useAccountState()
  const router = useRouter()
  const container = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const previewRequest = useRef<AbortController | null>(null)
  const [keyword, setKeyword] = useState(routeQuery ?? '')
  const [provider, setProvider] = useState(initial)
  const [open, setOpen] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [outcome, setOutcome] = useState<{ result?: SearchResult; error?: string }>()
  const [playing, setPlaying] = useState<string | null>(null)
  const { playTrackFromQueue } = usePlayerActions()
  const query = keyword.trim()
  const { accountId, revision } = account

  useEffect(() => {
    function outside(event: Event) {
      if (!container.current?.contains(event.target as Node)) setOpen(false)
    }
    window.addEventListener('pointerdown', outside)
    window.addEventListener('focusin', outside)
    return () => {
      window.removeEventListener('pointerdown', outside)
      window.removeEventListener('focusin', outside)
    }
  }, [])

  useEffect(() => {
    if (!open || !query) return
    const controller = new AbortController()
    previewRequest.current = controller
    const timer = window.setTimeout(async () => {
      try {
        const result = await searchTracks({ accountId, revision }, { provider, q: query, limit: 20 }, controller.signal)
        if (!controller.signal.aborted) setOutcome({ result: { ...result, items: uniqueSongs(result.items) } })
      } catch (error) {
        if (!controller.signal.aborted) setOutcome({ error: getErrorMessage(error, '搜索失败，请重试。', '搜索' + getMusicProviderLabel(provider) + '歌曲') })
      }
    }, 280)
    return () => {
      clearTimeout(timer)
      controller.abort()
      if (previewRequest.current === controller) previewRequest.current = null
    }
  }, [query, provider, keyword, open, accountId, revision, attempt])

  function record(q: string) {
    void recordSearch(account, q).catch((error: unknown) => {
      if (!generation.aborted) notify({ message: getErrorMessage(error, '搜索历史未保存。', '保存搜索历史'), tone: 'warning' })
    })
  }
  function submit(q: string) {
    if (!q) return
    if (outcome?.result && q === query) rememberPreview(generation, provider, q, outcome.result)
    setKeyword(q)
    record(q)
    setOpen(false)
    input.current?.blur()
    router.push(searchUrl(provider, q))
  }
  function clearPreview() {
    previewRequest.current?.abort()
    setOutcome(undefined)
  }
  function change(next: DiscoveryProvider) {
    if (next === provider) return
    clearPreview()
    setProvider(next)
    saveProvider(account, next)
    if (routeQuery !== null && query) {
      setOpen(false)
      router.push(searchUrl(next, query))
    } else {
      input.current?.focus()
      setOpen(true)
    }
  }

  return (
    <div ref={container} className="app-region-no-drag relative min-w-0 sm:min-w-56" onKeyDown={(event) => {
      if (event.key === 'Escape' && !(event.target as Element).closest('dialog')) setOpen(false)
    }}>
      <div className="flex h-10 w-64 max-w-full items-center gap-2 rounded-app-pill border border-app-border bg-app-panel py-1 pr-3 pl-1.5 text-app-muted shadow-app-panel backdrop-blur-app-panel transition-all duration-300 ease-out focus-within:border-app-border-strong focus-within:bg-app-panel-strong max-[360px]:gap-1 max-[360px]:px-1 xl:focus-within:w-72">
        <PlatformSelector compact label="搜索平台" value={provider} change={change} onOpen={() => setOpen(false)} />
        <span className="h-4 w-px shrink-0 bg-app-border-strong max-[360px]:hidden" />
        <input ref={input} type="search" aria-label="搜索音乐" maxLength={100} placeholder="搜索" enterKeyHint="search"
          className="min-w-0 flex-1 bg-transparent text-sm text-app-text outline-none placeholder:text-app-muted"
          value={keyword} onChange={(event) => { clearPreview(); setKeyword(event.target.value); setOpen(true) }}
          onFocus={() => setOpen(true)} onClick={() => setOpen(true)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); submit(query) }
          }} />
        <button type="button" aria-label="查看搜索结果" className="hidden size-6 shrink-0 items-center justify-center sm:flex" onClick={() => query ? submit(query) : input.current?.focus()}>
          {open && query && !outcome ? <Loader2 className="size-4 animate-spin" /> : <Search className="size-4" />}
        </button>
      </div>
      {open && (
        <div className="absolute -right-10 top-12 z-50 max-h-[min(450px,55dvh)] w-[430px] max-w-[calc(100vw-2rem)] overflow-y-auto overscroll-contain rounded-app-2xl border border-app-border bg-app-panel-strong p-2 shadow-app-panel backdrop-blur-app-panel sm:right-0">
          {!query ? <History account={account} select={submit} /> : !outcome ? (
            <p role="status" className="p-4 text-sm text-app-muted">搜索中…</p>
          ) : outcome.error ? (
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 text-sm"><p role="alert" className="min-w-0 break-words">{outcome.error}</p>
              <Button variant="ghost" onClick={() => { setAttempt(attempt + 1); setOutcome(undefined) }}>重试</Button></div>
          ) : !outcome.result?.items.length ? (
            <p role="status" className="p-4 text-sm text-app-muted">没有找到相关歌曲。</p>
          ) : (
            <>
              {outcome.result.items.slice(0, 5).map((track) => (
                <TrackListRow key={track.id} siteTrack={track} track={toViewTrack(track)} isResolving={playing === track.id}
                  onChoose={() => { record(query); setOpen(false) }} onPlay={() => {
                    void playTrackFromQueue({ track, queue: [track], onResolvingChange: setPlaying }).catch(() => {})
                  }} />
              ))}
              <Button variant="ghost" className="w-full" onClick={() => submit(query)}>查看全部结果</Button>
            </>
          )}
        </div>
      )}
    </div>
  )
}

function History({ account, select }: { account: AccountContext; select: (q: string) => void }) {
  const [items, setItems] = useState<string[]>()
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const { accountId, revision } = account
  useEffect(() => {
    const controller = new AbortController()
    void getSearchHistory({ accountId, revision }, controller.signal).then((data) => {
      if (!controller.signal.aborted) setItems(data.items)
    }, () => {
      if (!controller.signal.aborted) setError('搜索历史加载失败。')
    })
    return () => controller.abort()
  }, [accountId, revision, attempt])

  async function remove(q?: string) {
    setError('')
    try {
      setItems((await deleteSearch(account, q)).items)
    } catch {
      setError('删除失败，请重试。')
    }
  }
  return (
    <div className="px-2 py-1 text-sm">
      <div className="flex min-h-9 items-center justify-between px-2">
        <h3 className="font-medium">搜索历史</h3>
        {!!items?.length && <Button size="sm" variant="ghost" onClick={() => void remove()}>清空历史</Button>}
      </div>
      {error ? <p className="p-2 text-app-muted" role="alert">{error}
        <Button size="sm" variant="ghost" onClick={() => { setError(''); setAttempt(attempt + 1) }}>重新加载</Button></p> :
        !items?.length && <p className="p-2 text-app-muted">{items ? '暂无搜索历史' : '正在读取…'}</p>}
      {items?.map((q) => <div key={q} className="flex items-center gap-2 rounded-app-lg px-2 hover:bg-app-panel">
        <Clock3 className="size-4 shrink-0 text-app-muted" />
        <button className="h-10 min-w-0 flex-1 truncate text-left" onClick={() => select(q)}>{q}</button>
        <Button size="icon" variant="ghost" aria-label={'删除历史记录 ' + q} onClick={() => void remove(q)}><X /></Button>
      </div>)}
    </div>
  )
}
