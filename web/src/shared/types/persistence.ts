import type { Playlist } from './playlist'
import type { PersistedProfileState } from './profile'
import type { PersistedSettingsState } from './settings'
import type { Track } from './track'
import type { AuthSession } from './auth'

export type PersistedPlayMode = 'sequence' | 'shuffle' | 'repeat-one'
export type PersistenceEnvironment = 'dev' | 'prod'

export interface PersistedAuthState {
  kugouCookie: string
  currentSession: AuthSession | null
  savedSessions: AuthSession[]
}

export interface PersistedMusicState {
  tracks: Track[]
}

export interface PersistedPlaylistState {
  playlists: Playlist[]
  favoriteTrackIds: string[]
}

export interface PersistedPlaybackState {
  currentTrackId: string | null
  currentTrack: Track | null
  queueTrackIds: string[]
  queueTracks: Track[]
  playMode: PersistedPlayMode
  currentTime: number
  volume: number
}

export interface PersistedAppState {
  auth: PersistedAuthState
  music: PersistedMusicState
  playlists: PersistedPlaylistState
  playback: PersistedPlaybackState
  profile: PersistedProfileState
}

export type RecommendSectionKey = 'vip' | 'private' | 'treasure' | 'trend'

export type RecommendActiveIndexes = Record<RecommendSectionKey, number>

export interface PersistedUiState {
  searchProvider?: 'netease' | 'kugou'
  recommendProvider?: 'netease' | 'kugou'
  rankingProvider?: 'netease' | 'kugou'
  recommendIndexesByProvider?: Partial<Record<'netease' | 'kugou', RecommendActiveIndexes>>
  favoriteFilter?: { provider: 'all' | 'netease' | 'kugou' | 'qq'; query: string }
  scrollMemory: Record<string, number>
}

export interface PersistenceDiagnostics {
  environment: PersistenceEnvironment
  storageRoot: string
  rendererLegacyMigrationVersion: number
}

export type { PersistedSettingsState }
