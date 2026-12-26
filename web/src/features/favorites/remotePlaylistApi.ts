import { requestJson } from '@/shared/api/browser'
import { notify } from '@/shared/api/notice'
import { accountGeneration, accountStore } from '@/features/auth/useAccountState'
import type { AccountContext, ImportedPlaylist, MusicProvider, Playlist, PlaylistImport, RemoteList, Track } from '@/shared/contracts'
import { upsertPlaylist } from './playlistStore'

const path = (id: string) => '/playlists/' + encodeURIComponent(id)
const previews = new WeakMap<AbortSignal, Map<MusicProvider, string>>()
const writes = new WeakMap<AbortSignal, Map<string, Promise<unknown>>>()

function mutate(account: AccountContext, id: string, suffix: string, method: string, json?: unknown) {
  const signal = accountGeneration(account)
  const pending = writes.get(signal) ?? new Map<string, Promise<unknown>>()
  writes.set(signal, pending)
  const task = (pending.get(id) ?? Promise.resolve()).then(async () => {
    signal.throwIfAborted()
    const playlist = await requestJson<Playlist>(path(id) + suffix, { account, signal, method, json })
    signal.throwIfAborted()
    accountStore.getState().publishPlaylistChange(account, (all) => playlist
      ? upsertPlaylist(all, playlist) : all.filter((entry) => entry.id !== id))
    return playlist
  })
  pending.set(id, task.catch(() => {}))
  return task
}

export async function createPlaylist(account: AccountContext, title: string, tracks: Track[] = []) {
  const signal = accountGeneration(account)
  const playlist = await requestJson<Playlist>('/playlists', { account, signal, method: 'POST', json: { title: title.trim(), tracks } })
  signal.throwIfAborted()
  accountStore.getState().publishPlaylistChange(account, (all) => upsertPlaylist(all, playlist))
  return playlist
}

export function renamePlaylist(account: AccountContext, id: string, title: string) {
  return mutate(account, id, '', 'PATCH', { title: title.trim() })
}

export async function deletePlaylist(account: AccountContext, id: string) {
  await mutate(account, id, '', 'DELETE')
}

async function appendToPlaylist(account: AccountContext, id: string, input: { track: Track } | { tracks: Track[] }) {
  const signal = accountGeneration(account)
  const playlist = await mutate(account, id, '/members', 'POST', input)
  signal.throwIfAborted()
  notify({ message: '已添加到「' + playlist.title + '」', action: {
    label: '查看歌单',
    run: () => {
      if (!signal.aborted) window.dispatchEvent(new CustomEvent('lunarchant:playlist', { detail: id }))
    },
  } })
  return playlist
}

export function addMember(account: AccountContext, id: string, track: Track) {
  return appendToPlaylist(account, id, { track })
}

export function addMembers(account: AccountContext, id: string, tracks: Track[]) {
  return appendToPlaylist(account, id, { tracks })
}

export function removeMember(account: AccountContext, id: string, memberId: string) {
  return mutate(account, id, '/members/' + encodeURIComponent(memberId), 'DELETE')
}

export async function readRemoteLists(account: AccountContext, provider: MusicProvider, signal?: AbortSignal) {
  const scope = accountGeneration(account)
  const { bindingRevision, accounts } = accountStore.getState().session
  const result = await requestJson<{ items: RemoteList[] }>('/playlists/remote?provider=' + provider, {
    account, headers: { 'X-Binding-Revision': String(bindingRevision) }, signal: signal ? AbortSignal.any([signal, scope]) : scope, cache: 'no-store',
  })
  signal?.throwIfAborted()
  scope.throwIfAborted()
  const binding = accounts.find((item) => item.provider === provider)
  if (!binding || accountStore.getState().session.bindingRevision !== bindingRevision) {
    throw new Error('平台授权已变更，请重新读取歌单')
  }
  const seen = previews.get(scope) ?? new Map<MusicProvider, string>()
  seen.set(provider, binding.id)
  previews.set(scope, seen)
  return result.items
}

export async function importPlaylist(account: AccountContext, input: PlaylistImport, expectedBindingId?: string) {
  const signal = accountGeneration(account)
  const { bindingRevision: revision, accounts } = accountStore.getState().session
  const id = expectedBindingId ?? previews.get(signal)?.get(input.provider)
  if (!accounts.some((item) => item.id === id && item.provider === input.provider && item.authorizationStatus === 'AUTHORIZED')) {
    throw new Error('平台授权已变更，请重新打开导入列表')
  }
  const previous = accountStore.getState().favoriteTracks
  const result = await requestJson<ImportedPlaylist>('/playlists/import', {
    account, signal, headers: { 'X-Binding-Revision': String(revision) }, method: 'POST', json: input,
  })
  signal.throwIfAborted()
  accountStore.getState().publishPlaylistChange(account, (all) => upsertPlaylist(all, result.playlist))
  if (input.includeFavorites) {
    const state = accountStore.getState()
    const byId = new Map(state.playlistData?.library.map((track) => [track.id, track]))
    const favorites = result.favoriteTrackIds.map((id) => byId.get(id)).filter((track): track is Track => !!track)
    if (previous === state.favoriteTracks && favorites.length === result.favoriteTrackIds.length) {
      state.publishFavorites(account, favorites)
    } else {
      // 导入事务已提交。其他设备新增的红心可能不在当前曲库，单独刷新，避免重复导入。
      void state.refreshAccount().catch(() => {})
    }
  }
  return result
}
