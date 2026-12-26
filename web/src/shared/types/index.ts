// shared/types 的统一出口。
// 其他模块优先从这里导入类型，减少跨文件路径耦合。
export type {
  AppBackgroundConfig,
  BackgroundFit,
  BackgroundMode,
  BackgroundPlayback,
  BackgroundSettings,
} from './background'
export type { ColorRole, RadiusToken, ShadowToken } from './design'
export type { AudioFormat, PlaybackRequirement, Track, TrackSource } from './track'
export type { KugouLyricsResult, LyricWord, TimedLyricLine } from './lyric'
export type { Playlist } from './playlist'
export type { ListeningHistoryItem, PersistedProfileState } from './profile'
export type {
  AppThemeMode,
  AppearanceSettings,
  CoverShape,
  LegacyPlayerBackgroundKind,
  LyricAssistMode,
  LyricFontFamily,
  LyricMotionMode,
  PersistedSettingsState,
  PlayerBackgroundMode,
  PlayerLayout,
  PlayerOrbMode,
  PlayerPageSettings,
  SpectrumColorMode,
  SpectrumMotionMode,
} from './settings'
export type {
  PersistedAppState,
  PersistedAuthState,
  PersistenceDiagnostics,
  PersistenceEnvironment,
  PersistedMusicState,
  PersistedPlaybackState,
  PersistedPlaylistState,
  PersistedPlayMode,
  PersistedUiState,
  RecommendActiveIndexes,
  RecommendSectionKey,
} from './persistence'
export type { PlayerMode, PlayerState } from './player'
export type {
  AuthSession,
  KugouCaptchaResult,
  KugouCodeLoginResult,
  KugouRankCard,
  KugouRemotePlaylist,
  KugouRemotePlaylistTrack,
  KugouSearchTrack,
  KugouVerifyInfoResult,
  KugouVerifyUserParams,
  KugouVerifyUserResult,
  MusicProvider,
  NeteaseCaptchaLoginResult,
  NeteaseCaptchaResult,
  NeteaseQrCheckResult,
  NeteaseQrImageResult,
  NeteaseQrKeyResult,
  RemotePlaylist,
  RemoteFavoriteSnapshot,
  RemotePlaylistMutationResult,
  RemotePlaylistTrack,
} from './auth'
