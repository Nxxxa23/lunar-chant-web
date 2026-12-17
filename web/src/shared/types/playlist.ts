import type { MusicProvider } from './auth'

export interface Playlist {
  id: string
  title: string
  description: string
  coverUrl?: string | null
  trackIds: string[]
  remoteSource?: MusicProvider
  remoteListId?: string
  remoteGlobalCollectionId?: string | null
  remoteOwnerUserId?: string | null
  createdAt: string
  updatedAt: string
}
