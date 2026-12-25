import type {
  PersistedSettingsState,
  PersistedUiState,
  RecommendSectionKey,
  TimedLyricLine,
} from "@/shared/types";

export type MusicProvider = "netease" | "kugou" | "qq";
export type AccountContext = { accountId: string; revision: number };
export type ApiErrorBody = { code: string; message: string; requestId: string };
export type Versioned<T> = { version: number; data: T | null };

export type AuthorizationStatus = "AUTHORIZED" | "REAUTH_REQUIRED";

export interface AccountSummary {
  id: string;
  provider: MusicProvider;
  providerUserId: string;
  nickname: string;
  avatarUrl: string | null;
  vip: boolean;
  authorizationStatus: AuthorizationStatus;
}

export interface SessionView {
  user: { id: string; username: string } | null;
  bindingRevision: number;
  activeAccount: AccountSummary | null;
  accounts: AccountSummary[];
  revision: number;
}

export type AuthFlow = "qr" | "sms";
export type AuthStatus =
  | "pending"
  | "scanned"
  | "sms_sent"
  | "challenge_required"
  | "confirmed"
  | "expired"
  | "failed";

export interface AuthAttempt {
  id: string;
  status: AuthStatus;
  expiresAt: string;
  qrUrl?: string;
  pollAfterMs?: number;
  challenge?: Record<string, unknown>;
  session?: SessionView;
}

export interface Track {
  id: string;
  provider: MusicProvider;
  providerTrackKey: string;
  title: string;
  artists: string[];
  album: string | null;
  coverUrl: string | null;
  durationMs: number | null;
  providerData: Record<string, string | number | boolean | null>;
}

export interface PlaylistMember {
  track: Track;
  providerEntryId: string | null;
  origin: "REMOTE" | "LOCAL";
}

export interface PlatformPlaylist {
  provider: MusicProvider;
  providerPlaylistId: string;
  providerOwnerUserId: string | null;
  globalCollectionId: string | null;
  title: string;
  description: string;
  coverUrl: string | null;
  members: PlaylistMember[];
}

export interface Playlist extends PlatformPlaylist {
  id: string;
  syncedAt: string;
}

export interface PlaylistItemResult {
  trackId: string;
  present: boolean;
  errorCode?: string;
}

export interface PlaybackStateData {
  currentTrack: Track | null;
  queue: Track[];
  currentTimeMs: number;
  volume: number;
  mode: "sequence" | "shuffle" | "repeat-one";
}

type WithBackgroundAsset<T extends { background: object }> = Omit<
  T,
  "background"
> & {
  background: T["background"] & { assetId: string | null };
};

export type SettingsData = Omit<
  PersistedSettingsState,
  "appearance" | "player"
> & {
  appearance: WithBackgroundAsset<PersistedSettingsState["appearance"]>;
  player: WithBackgroundAsset<PersistedSettingsState["player"]>;
};

export type UiStateData = PersistedUiState;
export type PlaybackState = Versioned<PlaybackStateData>;
export type Settings = Versioned<SettingsData>;
export type UiState = Versioned<UiStateData>;

export interface HistoryEvent {
  track: Track;
  playedAt: string;
  listenedMs: number;
  seq: number;
}

export interface HistorySummary {
  listenedMs: number;
  playCount: number;
  topTracks: { track: Track; playCount: number; listenedMs: number }[];
  days: { date: string; count: number }[];
}

export interface AccountLibrary {
  items: Track[];
}

export interface ReleaseVersion {
  version: string;
  buildId: string;
  releasedAt: string;
}

export interface PlatformAuthContext {
  flow: AuthFlow;
  phone?: string;
  qrKey?: string;
  challenge?: Record<string, unknown>;
}

export interface PlatformAuthState {
  provider: MusicProvider;
  attempt: AuthAttempt;
  context: PlatformAuthContext;
}

export interface PlatformAuthResult {
  attempt: AuthAttempt;
  context: PlatformAuthContext;
  confirmed?: Omit<
    AccountSummary,
    "id" | "provider" | "authorizationStatus"
  > & { credential: string };
}

export interface PlatformCredential {
  provider: MusicProvider;
  credential: string;
}

export interface RecommendationResult {
  sections: { key: RecommendSectionKey; items: Track[] }[];
}

export interface SearchResult {
  items: Track[];
  nextCursor: string | null;
}

export interface LyricsResult {
  lines: TimedLyricLine[];
}

export interface PlatformSource {
  url: string;
  headers: Record<string, string>;
  expiresAt: string;
  durationMs: number | null;
}

export type MediaSource = Omit<PlatformSource, "url" | "headers"> & {
  mediaUrl: string;
};
export type { TimedLyricLine };
