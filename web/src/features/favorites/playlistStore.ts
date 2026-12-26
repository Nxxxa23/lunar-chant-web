import type { Playlist, Track } from '@/shared/contracts'

export type PlaylistData = { playlists: Playlist[]; library: Track[] }

export function playlistDataFor(playlists: Playlist[], favorites: Track[]): PlaylistData {
  const library = new Map(favorites.map((track) => [track.id, track]))
  for (const playlist of playlists) {
    for (const { track } of playlist.members) library.set(track.id, track)
  }
  return { playlists, library: [...library.values()] }
}

export function upsertPlaylist(playlists: Playlist[], playlist: Playlist): Playlist[] {
  return playlists.some(({ id }) => id === playlist.id)
    ? playlists.map((item) => item.id === playlist.id ? playlist : item)
    : [playlist, ...playlists]
}
