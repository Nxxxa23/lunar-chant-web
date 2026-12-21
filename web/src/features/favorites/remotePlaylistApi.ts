import { requestJson } from '@/shared/api/browser'
import type { AccountContext, AccountLibrary, Playlist, PlaylistItemResult, Track } from '@/shared/contracts'

type PlaylistList = { items: Playlist[] }

export function readPlaylists(account: AccountContext, signal?: AbortSignal) {
  return requestJson<PlaylistList>('/playlists', { account, signal, cache: 'no-store' })
}

export function readAccountLibrary(account: AccountContext, signal?: AbortSignal) {
  return requestJson<AccountLibrary>('/me/library', { account, signal, cache: 'no-store' })
}

export function importCurrentProviderPlaylists(account: AccountContext) {
  return requestJson<PlaylistList & { syncedAt: string; favoriteTrackIds: string[] }>('/playlists/sync', {
    account, method: 'POST',
  })
}

export function createCurrentProviderPlaylist(account: AccountContext, title: string, tracks: Track[]) {
  return requestJson<{ playlist: Playlist; itemResults: PlaylistItemResult[] }>('/playlists', {
    account, method: 'POST', json: { title: title.trim() || '新建歌单', tracks },
  })
}

function playlistPath(id: string) {
  return `/playlists/${encodeURIComponent(id)}`
}

export function deleteCurrentProviderPlaylist(account: AccountContext, id: string) {
  return requestJson<void>(playlistPath(id), { account, method: 'DELETE' })
}

export function setCurrentProviderPlaylistTrack(account: AccountContext, id: string, track: Track, present: boolean) {
  return requestJson<{ playlist: Playlist; present: boolean }>(
    `${playlistPath(id)}/tracks/${encodeURIComponent(track.id)}`,
    { account, method: 'PUT', json: { track, present } },
  )
}
