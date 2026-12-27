import Link from 'next/link'
import { useEffect, useRef, useState, type ChangeEventHandler } from 'react'
import { Check, ListMusic, Loader2 } from 'lucide-react'
import { MUSIC_ACCOUNTS_PATH } from '@/app/navigation'
import { accountStore, getAccountContext, useAccountState } from '@/features/auth/useAccountState'
import { notify } from '@/shared/api/notice'
import type { MusicProvider, PlaylistImport, RemoteList } from '@/shared/contracts'
import { getErrorMessage } from '@/shared/lib/error'
import { browserUuid } from '@/shared/lib/browserUuid'
import { discoveryPlatforms, getMusicProviderLabel } from '@/shared/lib/musicProvider'
import { AppDialog } from '@/shared/ui/AppDialog'
import { Button } from '@/shared/ui/button'
import { CachedImage } from '@/shared/ui/CachedImage'
import { importPlaylist, readRemoteLists } from './remotePlaylistApi'

export type ImportJob = {
  bindingId: string
  item: RemoteList
  input: PlaylistImport
  status: 'waiting' | 'busy' | 'failed' | 'done'
  result?: string
}

function ImportCheckbox({ checked, onChange }: {
  checked: boolean
  onChange: ChangeEventHandler<HTMLInputElement>
}) {
  return (
    <span className="relative grid size-[18px] shrink-0 place-items-center rounded-[5px] has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-app-accent">
      <input type="checkbox" checked={checked} onChange={onChange}
        className="peer size-full cursor-pointer appearance-none rounded-[inherit] border border-app-muted/70 bg-transparent transition-colors hover:border-app-muted checked:border-app-muted checked:bg-app-accent-soft forced-colors:appearance-auto" />
      <Check aria-hidden="true" className="pointer-events-none absolute size-3 stroke-[2.5] text-app-text opacity-0 peer-checked:opacity-100 forced-colors:hidden" />
    </span>
  )
}

export function ImportPlaylistsDialog({ initial, close, remember, reopen }: {
  initial: ImportJob[]
  close: () => void
  remember: (jobs: ImportJob[]) => void
  reopen: () => void
}) {
  const { session, generation } = useAccountState()
  const providers = session.qqAuthorizationAvailable || session.accounts.some((item) => item.provider === 'qq')
    ? discoveryPlatforms : discoveryPlatforms.filter((item) => item !== 'qq')
  const [provider, setProvider] = useState<MusicProvider>(() => initial[0]?.input.provider ??
    session.accounts.find((item) => item.authorizationStatus === 'AUTHORIZED')?.provider ?? 'netease')
  const [attempt, setAttempt] = useState(0)
  const [preview, setPreview] = useState<{ bindingId: string; lists: RemoteList[] }>()
  const [error, setError] = useState('')
  const [selected, setSelected] = useState<string[]>([])
  const [withLikes, setWithLikes] = useState(false)
  const [jobs, setJobs] = useState(initial)
  const [busy, setBusy] = useState(false)
  const running = useRef(false)
  const binding = session.accounts.find((item) => item.provider === provider)
  const authorized = binding?.authorizationStatus === 'AUTHORIZED'
  const bindingId = binding?.id
  const credentialVersion = binding?.credentialVersion
  const lists = preview?.bindingId === binding?.id ? preview?.lists : undefined
  const progress = jobs.length > 0
  const replaced = progress && jobs[0].bindingId !== binding?.id
  const failed = jobs.filter((job) => job.status === 'failed')
  const chosen = progress ? jobs.map(({ item }) => item) :
    lists?.filter((item) => selected.includes(item.providerPlaylistId)) ?? []
  const showLikes = chosen.some((item) => item.isFavorite)
  const count = chosen.reduce((total, item) => total + item.trackCount, 0)
  const name = getMusicProviderLabel(provider)

  useEffect(() => {
    const account = getAccountContext()
    if (!account || !authorized || progress) return
    const controller = new AbortController()
    void readRemoteLists(account, provider, controller.signal).then((items) => {
      if (controller.signal.aborted || !bindingId) return
      setPreview({ bindingId, lists: items })
      setSelected([])
      setWithLikes(false)
    }, (error: unknown) => {
      if (!controller.signal.aborted) setError(getErrorMessage(error, '未能读取歌单，请重试。', '读取' + name + '歌单列表'))
    })
    return () => controller.abort()
  }, [provider, authorized, attempt, progress, bindingId, credentialVersion, name])

  function select(ids: string[]) {
    setSelected(ids)
    if (!lists?.some((item) => item.isFavorite && ids.includes(item.providerPlaylistId))) setWithLikes(false)
  }

  async function run(single?: ImportJob) {
    const account = getAccountContext()
    if (!account || !authorized || replaced || running.current || !chosen.length) return
    running.current = true
    setBusy(true)
    let batch: ImportJob[] = progress ? jobs : chosen.map((item) => ({
      item, bindingId: binding.id, status: 'waiting', input: {
        provider, providerPlaylistId: item.providerPlaylistId,
        requestId: browserUuid(), includeFavorites: item.isFavorite && withLikes,
      },
    }))
    function update(job: ImportJob, status: ImportJob['status'], result?: string) {
      batch = batch.map((entry) => entry.input === job.input ? { ...entry, status, result } : entry)
      setJobs(batch)
      remember(batch)
    }
    try {
      for (const job of batch) {
        if (generation.aborted) return
        if (job.status === 'done' || (single && job !== single)) continue
        const current = accountStore.getState().session.accounts.find((entry) => entry.provider === provider)
        if (!current || current.id !== job.bindingId || current.authorizationStatus !== 'AUTHORIZED') {
          const reason = current?.id === job.bindingId ? '请重新授权后重试。' : '平台账号已更改，请重新选择歌单。'
          batch = batch.map((entry) => entry.status === 'waiting' ? { ...entry, status: 'failed', result: reason } : entry)
          setJobs(batch)
          remember(batch)
          break
        }
        update(job, 'busy')
        try {
          const result = await importPlaylist(account, job.input, job.bindingId)
          update(job, 'done', result.playlist.title)
        } catch (error) {
          update(job, 'failed', getErrorMessage(error, '导入失败，请重试。', '导入' + name + '歌单'))
        }
      }
      const failures = batch.filter((job) => job.status === 'failed').length
      if (!generation.aborted && failures) notify({
        message: '已导入' + (batch.length - failures) + '张歌单，' + failures + '张未完成',
        tone: 'warning', action: { label: '查看详情', run: reopen },
      })
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  return (
    <AppDialog title={progress ? '导入详情' : '导入歌单'} className="max-w-xl" busy={busy} onClose={close}
      footer={<>
        {showLikes && !progress && (
          <label className="mb-2 flex w-full cursor-pointer items-center gap-2 pt-2 text-sm">
            <ImportCheckbox checked={withLikes} onChange={(event) => setWithLikes(event.target.checked)} />
            同时添加到本站我喜欢的音乐
          </label>
        )}
        <span className="mr-auto text-sm text-app-muted" aria-live="polite">
          {progress ? '已完成 ' + jobs.filter((job) => job.status === 'done').length + ' / ' + jobs.length + ' 张' : '已选 ' + chosen.length + ' 张歌单'} · {count} 首
        </span>
        {progress && !failed.length
          ? <Button disabled={busy} onClick={close}>{busy ? '导入中…' : '完成'}</Button>
          : <Button disabled={busy || !authorized || replaced || !chosen.length} onClick={() => void run()}>{progress ? '重试未完成项' : '确认导入'}</Button>}
      </>}>
      {!progress && <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex rounded-app-pill border border-app-border bg-app-panel p-1">
          {providers.map((value) => (
            <Button key={value} variant={provider === value ? 'default' : 'ghost'} aria-pressed={provider === value}
              className="rounded-app-pill" size="sm" onClick={() => {
                if (provider === value) return
                setPreview(undefined)
                select([])
                setProvider(value)
                setError('')
              }}>{getMusicProviderLabel(value)}</Button>
          ))}
        </div>
        {authorized && lists?.length ? <Button size="sm" variant="ghost"
          onClick={() => select(selected.length === lists.length ? [] : lists.map((item) => item.providerPlaylistId))}>
          {selected.length === lists.length ? '取消全选' : '全选'}
        </Button> : null}
      </div>}
      {authorized && replaced && <p role="alert" className="text-sm">平台账号已更改，请重新选择歌单。</p>}
      {!authorized && <div className="flex flex-wrap items-center justify-between gap-2 rounded-app-xl bg-app-panel p-4 text-sm">
        {provider === 'qq' ? '导入QQ音乐歌单需要有效授权' : binding ? name + '需要重新授权' : '绑定' + name + '后即可导入歌单'}
        <Button asChild size="sm"><Link href={MUSIC_ACCOUNTS_PATH}>{provider === 'qq' ? '查看授权' : binding ? '重新授权' : '去绑定'}</Link></Button>
      </div>}
      {authorized && !progress && (error ? <div role="alert" className="break-words text-sm">{error}
        <Button variant="ghost" onClick={() => { setError(''); setAttempt(attempt + 1) }}>重试</Button></div> :
        !lists?.length ? <p role="status" className="py-8 text-center text-sm text-app-muted">{lists ? '没有可导入的歌单' : '正在读取歌单…'}</p> :
        lists.map((item) => {
          const id = item.providerPlaylistId
          const checked = selected.includes(id)
          return (
            <label key={id} className="mb-1 flex cursor-pointer items-center gap-3 rounded-app-xl py-2 pr-4 pl-2 hover:bg-app-panel has-checked:bg-app-panel">
              <span className="relative flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-app-lg bg-app-panel">
                <ListMusic className="size-5" />
                <CachedImage src={item.coverUrl} imageSize={96} className="absolute inset-0 size-full object-cover" alt="" />
              </span>
              <span className="min-w-0 flex-1"><span className="block truncate">{item.title}</span>
                <span className="text-xs text-app-muted">{item.trackCount} 首歌曲</span>
              </span>
              <ImportCheckbox checked={checked}
                onChange={() => select(checked ? selected.filter((key) => key !== id) : [...selected, id])} />
            </label>
          )
        }))}
      {jobs.map((job) => (
        <div key={job.input.requestId} className="flex items-center gap-3 rounded-app-xl px-2 py-3">
          <div className="min-w-0 flex-1">
            <p className="truncate">{job.item.title}</p>
            <p className="break-all text-sm text-app-muted">
              {job.status === 'waiting' ? '等待导入' : job.status === 'busy' ? '导入中…' :
                job.status === 'done' ? '已导入「' + job.result + '」' : '未完成 · ' + job.result}
            </p>
          </div>
          {job.status === 'done' && <Check className="size-5" />}
          {job.status === 'busy' && <Loader2 className="size-5 animate-spin" />}
          {job.status === 'failed' && <Button variant="subtle" size="sm" disabled={busy || !authorized || replaced} onClick={() => void run(job)}>重试</Button>}
        </div>
      ))}
    </AppDialog>
  )
}
