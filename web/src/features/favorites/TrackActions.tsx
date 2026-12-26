import { useRef, useState } from 'react'
import { Heart, ListMusic, ListPlus, Plus } from 'lucide-react'
import { getAccountContext, useAccountState } from '@/features/auth/useAccountState'
import { notify } from '@/shared/api/notice'
import type { Track } from '@/shared/contracts'
import { getErrorMessage } from '@/shared/lib/error'
import { cn } from '@/shared/lib/utils'
import { AppDialog } from '@/shared/ui/AppDialog'
import { Button } from '@/shared/ui/button'
import { toggleFavorite } from './remoteFavoriteApi'
import { addMember, createPlaylist } from './remotePlaylistApi'

type Props = { track: Track; floating?: boolean }
export function FavoriteButton({ track, floating }: Props) {
  const { favoriteTrackIds } = useAccountState()
  const liked = favoriteTrackIds.includes(track.id)
  return (
    <Button type="button" variant={floating ? 'subtle' : 'ghost'} size="icon"
      aria-label={liked ? '取消喜欢' : '喜欢歌曲'} aria-pressed={liked}
      className="motion-safe:active:scale-90"
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.stopPropagation()
        void toggleFavorite(track)
      }}>
      <Heart className={cn(liked && 'fill-current text-app-accent')} />
    </Button>
  )
}

export function AddToPlaylist({ track, floating }: Props) {
  const [selected, setSelected] = useState<Track>()
  return (
    <>
      <Button type="button" size="icon" variant={floating ? 'subtle' : 'ghost'} aria-label="加入歌单"
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => { event.stopPropagation(); setSelected(track) }}>
        <ListPlus />
      </Button>
      {selected ? <AddDialog track={selected} close={() => setSelected(undefined)} /> : null}
    </>
  )
}

function AddDialog({ track, close }: { track: Track; close: () => void }) {
  const { playlistData, generation } = useAccountState()
  const [title, setTitle] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  async function save(id?: string) {
    const account = getAccountContext()
    if (!account || pending.current || (!id && !title.trim())) return
    pending.current = true
    setBusy(true)
    setError('')
    try {
      if (id) await addMember(account, id, track)
      else {
        const created = await createPlaylist(account, title, [track])
        if (!generation.aborted) notify({ message: '已添加到「' + created.title + '」', action: {
          label: '查看歌单', run: () => {
            if (!generation.aborted) window.dispatchEvent(new CustomEvent('lunarchant:playlist', { detail: created.id }))
          },
        } })
      }
      close()
    } catch (error) {
      setError(getErrorMessage(error, '未能加入歌单，请重试。'))
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  return (
    <AppDialog title="加入歌单" onClose={close} busy={busy}
      footer={<form className="flex w-full flex-col gap-2 sm:flex-row" onSubmit={(event) => { event.preventDefault(); void save() }}>
        <input className="h-10 min-w-0 rounded-app-pill border border-app-border bg-app-panel px-4 text-sm sm:flex-1" aria-label="新歌单名称" placeholder="新歌单名称" value={title} disabled={busy} onChange={(event) => setTitle(event.target.value)} />
        <Button className="rounded-app-pill" disabled={busy || !title.trim()}><Plus />新建并加入</Button>
      </form>}>
      <p className="mb-3 truncate text-sm text-app-muted">{track.title} · {track.artists.join(' / ')}</p>
      {error ? <p role="alert" className="mb-3 text-sm text-app-danger">{error}</p> : null}
      {playlistData?.playlists.map((item) => (
        <Button key={item.id} type="button" variant="ghost" disabled={busy}
          className="h-12 w-full justify-start text-app-text" onClick={() => void save(item.id)}>
          <ListMusic /><span className="truncate">{item.title}</span>
          <span className="ml-auto text-xs text-app-muted">{item.members.length} 首</span>
        </Button>
      ))}
      {!playlistData?.playlists.length && <p className="py-6 text-center text-sm text-app-muted">还没有歌单，可以新建一张。</p>}
    </AppDialog>
  )
}
