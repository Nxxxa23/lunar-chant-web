import { useRef, useState } from 'react'
import { Disc3, Plus } from 'lucide-react'
import { getAccountContext } from '@/features/auth/useAccountState'
import type { Playlist, Track } from '@/shared/contracts'
import { notify } from '@/shared/api/notice'
import { getErrorMessage } from '@/shared/lib/error'
import { AppDialog } from '@/shared/ui/AppDialog'
import { Button } from '@/shared/ui/button'
import { MediaCard } from '@/shared/ui/MediaCard'
import { addMembers, createPlaylist, deletePlaylist, renamePlaylist } from './remotePlaylistApi'
import { PlaylistTrackPicker } from './PlaylistTrackPicker'

const card = 'group aspect-11/13 w-full max-w-[220px] motion-safe:hover:-translate-y-1 hover:brightness-105'

export function PlaylistCards({ items, create, open }: {
  items: Playlist[]
  create: () => void
  open: (id: string) => void
}) {
  return (
    <div className="mt-8 grid grid-cols-2 gap-4 sm:grid-cols-[repeat(auto-fill,minmax(180px,1fr))] sm:gap-8 lg:gap-12">
      <MediaCard className={card} overlayClassName="bg-[linear-gradient(135deg,var(--color-panel-strong),var(--color-bg-soft))]">
        <button type="button" className="absolute inset-0 flex flex-col items-center justify-center" onClick={create}>
          <span className="mb-4 flex size-14 items-center justify-center rounded-app-2xl bg-app-panel transition motion-safe:group-hover:scale-105">
            <Plus className="size-7" />
          </span>
          <span className="text-xl font-semibold sm:text-2xl">新建歌单</span>
        </button>
      </MediaCard>
      {items.map((item) => (
        <MediaCard key={item.id} className={card} coverUrl={item.coverUrl || item.members[0]?.track.coverUrl}
          fallback={<Disc3 className="absolute -top-6 -right-5 size-40 text-app-muted/20" strokeWidth={1} />}>
          <button type="button" className="absolute inset-0 text-left" onClick={() => open(item.id)}>
            <div className="absolute inset-x-4 bottom-4 sm:inset-x-5 sm:bottom-5">
              <h3 className="line-clamp-2 break-all text-xl font-semibold text-white sm:text-2xl">{item.title}</h3>
              <p className="mt-1 text-sm text-white/80">{item.members.length} 首歌曲</p>
            </div>
          </button>
        </MediaCard>
      ))}
    </div>
  )
}

const labels = { create: '新建歌单', rename: '重命名歌单', add: '添加歌曲', delete: '删除歌单' }
export type EditMode = keyof typeof labels

export function EditPlaylistDialog({ mode, playlist, favorites, playlists, close, navigate }: {
  mode: EditMode
  playlist?: Playlist
  favorites: Track[]
  playlists: Playlist[]
  close: () => void
  navigate: (id?: string) => void
}) {
  const [title, setTitle] = useState(mode === 'rename' ? playlist?.title ?? '' : '')
  const [selected, setSelected] = useState(() => new Map<string, Track>())
  const pending = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const editName = mode === 'create' || mode === 'rename'
  const picker = mode === 'create' || mode === 'add'

  function toggle(tracks: Track[], checked: boolean) {
    setSelected((previous) => {
      const next = new Map(previous)
      for (const track of tracks) {
        if (checked) next.set(track.id, track)
        else next.delete(track.id)
      }
      return next
    })
  }

  async function submit() {
    const account = getAccountContext()
    if (pending.current || !account || (editName && !title.trim()) || (mode === 'add' && !selected.size)) return
    pending.current = true
    setBusy(true)
    setError('')
    try {
      if (mode === 'create') {
        const result = await createPlaylist(account, title, [...selected.values()])
        navigate(result.id)
      } else if (playlist && mode === 'rename') {
        await renamePlaylist(account, playlist.id, title)
      } else if (playlist && mode === 'delete') {
        await deletePlaylist(account, playlist.id)
        navigate()
        notify({ message: '已删除「' + playlist.title + '」' })
      } else if (playlist && mode === 'add') {
        await addMembers(account, playlist.id, [...selected.values()])
      }
      close()
    } catch (error) {
      setError(getErrorMessage(error, labels[mode] + '失败，请重试。'))
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  return (
    <AppDialog title={labels[mode]} onClose={close} busy={busy} className={picker ? 'max-w-lg' : undefined}
      footer={<>
        {error && <p role="alert" className="w-full text-sm text-app-danger">{error}</p>}
        {picker && <span role="status" className="mr-auto whitespace-nowrap text-sm text-app-muted">已选 <strong className="font-semibold tabular-nums text-app-text">{selected.size}</strong> 首</span>}
        <Button variant="ghost" disabled={busy} onClick={close}>取消</Button>
        <Button className={mode === 'delete' ? 'bg-app-danger text-white' : undefined}
          disabled={busy || (editName && !title.trim()) || (mode === 'add' && !selected.size)}
          onClick={() => void submit()}>
          {busy ? '保存中…' : mode === 'delete' ? '确认删除' : mode === 'create' ? '创建歌单' : mode === 'add' ? '添加到歌单' : '保存'}
        </Button>
      </>}>
      {mode === 'delete' && <p className="break-all text-sm leading-6">确定删除「{playlist?.title}」吗？其他歌单、喜欢和听歌记录都会保留。</p>}
      {editName && <input aria-label="歌单名称" placeholder="歌单名称" className="h-11 w-full rounded-app-xl border border-app-border bg-app-panel px-4"
        value={title} disabled={busy} onChange={(event) => setTitle(event.target.value)}
        onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) void submit() }} />}
      {picker && <PlaylistTrackPicker favorites={favorites} playlists={playlists} selected={selected} disabled={busy} onToggle={toggle} />}
    </AppDialog>
  )
}
