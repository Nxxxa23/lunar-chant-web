'use client'

import { useMemo, useState } from 'react'
import { ArrowLeft, Download, Pencil, Plus, Trash2 } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { getAccountContext, useAccountState } from '@/features/auth/useAccountState'
import { notify } from '@/shared/api/notice'
import { getErrorMessage } from '@/shared/lib/error'
import { getMusicProviderLabel } from '@/shared/lib/musicProvider'
import { usePageScrollMemory } from '@/shared/lib/pageScrollMemory'
import { Button } from '@/shared/ui/button'
import { CollectionStatus } from './CollectionStatus'
import { PlaylistCards, EditPlaylistDialog, type EditMode } from './FavoritePlaylistComponents'
import { ImportPlaylistsDialog, type ImportJob } from './ImportPlaylistsDialog'
import { SiteTrackList, TrackFilter } from './SiteTrackList'
import { removeMember } from './remotePlaylistApi'

const lastImports = new WeakMap<AbortSignal, ImportJob[]>()

export function FavoritesPage({ id }: { id: string | null }) {
  const { session, playlistData } = useAccountState()
  if (!session.user) return null
  if (!playlistData) return <CollectionStatus title="歌单" />
  return <SitePlaylists key={session.user.id} id={id} />
}

function SitePlaylists({ id }: { id: string | null }) {
  const router = useRouter()
  const { playlistData, favoriteTracks, generation } = useAccountState()
  const playlist = playlistData?.playlists.find((entry) => entry.id === id)
  const tracks = useMemo(() => playlist?.members.map((member) => member.track) ?? [], [playlist])
  const ref = usePageScrollMemory<HTMLElement>(id ? 'playlist:' + id : 'page:/favorites', { container: 'main' })
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [edit, setEdit] = useState<EditMode>()
  const [jobs, setJobs] = useState<ImportJob[]>(() => lastImports.get(generation) ?? [])
  const [dialog, setDialog] = useState<'import' | 'details'>()

  function navigate(target?: string) {
    setQuery('')
    const path = target ? '/favorites?id=' + encodeURIComponent(target) : '/favorites'
    if (target) router.push(path, { scroll: false })
    else router.replace(path, { scroll: false })
  }

  async function remove(memberId: string) {
    const account = getAccountContext()
    if (!account || !playlist || busy) return
    setBusy(true)
    try {
      await removeMember(account, playlist.id, memberId)
    } catch (error) {
      notify({ tone: 'error', message: getErrorMessage(error, '未能移出歌曲，请重试。') })
    } finally {
      setBusy(false)
    }
  }

  return (
    <section ref={ref} className="mx-auto flex min-h-full w-full max-w-6xl flex-col pb-40 pt-4 sm:pt-10">
      {id ? (
        <div><Button variant="ghost" size="sm" className="-ml-3" onClick={() => navigate()}><ArrowLeft />返回歌单</Button></div>
      ) : <p className="text-xs uppercase tracking-[0.28em] text-app-muted">LunarChant Playlists</p>}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-4">
        <h2 className="min-w-0 break-all text-4xl font-semibold tracking-[-0.04em]">{id ? playlist?.title ?? '找不到这张歌单' : '歌单'}</h2>
        {playlist ? (
          <div className="flex gap-2">
            <Button variant="subtle" className="rounded-app-pill" onClick={() => setEdit('add')}><Plus />添加歌曲</Button>
            <Button variant="ghost" size="icon" aria-label="重命名歌单" onClick={() => setEdit('rename')}><Pencil /></Button>
            <Button variant="ghost" size="icon" aria-label="删除歌单" onClick={() => setEdit('delete')}><Trash2 /></Button>
          </div>
        ) : !id && <div className="flex flex-wrap items-center gap-2">
          {!!jobs.length && <Button variant="ghost" size="sm" onClick={() => setDialog('details')}>导入详情</Button>}
          <Button variant="subtle" className="rounded-app-pill" onClick={() => setDialog('import')}><Download />导入歌单</Button>
        </div>}
      </div>
      {playlist ? (
        <>
          {playlist.description && <p className="mt-4 line-clamp-3 max-w-2xl break-all text-sm text-app-muted">{playlist.description}</p>}
          <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-app-muted">{tracks.length} 首歌曲{playlist.provider && ' · 导入自' + getMusicProviderLabel(playlist.provider)}</p>
            <TrackFilter value={query} change={setQuery} />
          </div>
          <SiteTrackList tracks={tracks} members={playlist.members} remove={remove} busy={busy} query={query} />
        </>
      ) : !id && <PlaylistCards items={playlistData?.playlists ?? []} create={() => setEdit('create')} open={navigate} />}
      {edit && <EditPlaylistDialog mode={edit} playlist={playlist} favorites={favoriteTracks} playlists={playlistData?.playlists ?? []}
        close={() => setEdit(undefined)} navigate={navigate} />}
      {dialog && <ImportPlaylistsDialog initial={dialog === 'details' ? jobs : []} remember={(batch) => { lastImports.set(generation, batch); setJobs(batch) }}
        close={() => setDialog(undefined)} reopen={() => setDialog('details')} />}
    </section>
  )
}
