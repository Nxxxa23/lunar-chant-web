import type { AccountContext, Playlist, Track } from '@/shared/contracts'
import type { Playlist as ViewPlaylist } from '@/shared/types'
import { readAccountLibrary, readPlaylists } from './remotePlaylistApi'

export type PlaylistData = {
  playlists: Playlist[]
  library: Track[]
}

export async function readPlaylistData(account: AccountContext, signal?: AbortSignal): Promise<PlaylistData> {
  const [playlists, library] = await Promise.all([
    readPlaylists(account, signal),
    readAccountLibrary(account, signal),
  ])
  return { playlists: playlists.items, library: library.items }
}

export function upsertPlaylist(playlists: Playlist[], playlist: Playlist): Playlist[] {
  return playlists.some(({ id }) => id === playlist.id)
    ? playlists.map((item) => item.id === playlist.id ? playlist : item)
    : [...playlists, playlist]
}

export function toViewPlaylist(playlist: Playlist): ViewPlaylist {
  return {
    id: playlist.id,
    title: playlist.title,
    description: playlist.description || '从远程音乐账号同步的歌单',
    coverUrl: playlist.coverUrl,
    trackIds: playlist.members.map(({ track }) => track.id),
    remoteSource: playlist.provider,
    remoteListId: playlist.providerPlaylistId,
    remoteOwnerUserId: playlist.providerOwnerUserId,
    remoteGlobalCollectionId: playlist.globalCollectionId,
    createdAt: playlist.syncedAt,
    updatedAt: playlist.syncedAt,
  }
}
