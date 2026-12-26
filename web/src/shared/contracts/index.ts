import type {
  PersistedSettingsState,
  PersistedUiState,
  RecommendSectionKey,
  TimedLyricLine,
} from "@/shared/types";

export type MusicProvider = "netease" | "kugou" | "qq";
/** accountId is the site user ID. Platform IDs belong to AccountSummary only. */
export type AccountContext = { accountId: string; revision: number };
export type PlatformErrorDetails = {
  operation: string;
  provider?: MusicProvider;
  upstreamStatus?: number;
  upstreamState?: number;
  sdkStatus?: number;
  upstreamCode?: number;
  upstreamSubcode?: number;
  upstreamMessage?: string;
  connectionCode?: string;
};
export type ApiErrorBody = {
  code: string;
  message: string;
  requestId: string;
  platform?: PlatformErrorDetails;
};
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
  credentialVersion: string;
}

export interface SessionView {
  user: { id: string; username: string; storageKey: string } | null;
  bindingRevision: number;
  accounts: AccountSummary[];
  qqAuthorizationAvailable?: boolean;
  revision: number;
}

export type AuthFlow = "qr" | "sms";
export type QqAuthChannel = "qq" | "wechat";
export type PlatformAuthInput = {
  provider: MusicProvider;
  flow: AuthFlow;
  channel?: QqAuthChannel;
  phone?: string;
};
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

export interface Playlist extends Omit<
  PlatformPlaylist,
  "provider" | "providerPlaylistId" | "members"
> {
  id: string;
  provider: MusicProvider | null;
  providerPlaylistId: string | null;
  members: (PlaylistMember & { memberId: string })[];
  syncedAt: string;
}

export interface RemoteList extends Omit<PlatformPlaylist, "members"> {
  trackCount: number;
  isFavorite: boolean;
}
export interface PlaylistImport {
  provider: MusicProvider;
  providerPlaylistId: string;
  requestId: string;
  includeFavorites: boolean;
}
export interface ImportReceiptQuery extends PlaylistImport {
  accountId: string;
  credentialVersion: string;
}
export interface ImportedPlaylist {
  playlist: Playlist;
  favoriteTrackIds: string[];
}
export interface SiteFavorites {
  trackIds: string[];
  items: Track[];
}

export interface PlaybackStateData {
  currentTrack: Track | null;
  queue: Track[];
  queueIndex: number;
  muted: boolean;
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

export interface HistoryItem {
  eventId: string;
  track: Track;
  playedAt: string;
  sourceName: string;
}
export interface HistoryPage {
  items: HistoryItem[];
  nextCursor: string | null;
}
export interface HistoryEvent {
  /** Only sent to Next.js for seq=0. */
  mediaUrl?: string;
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
  channel?: QqAuthChannel;
  qqAttemptId?: string;
  qqQr?: {
    type: "qq" | "wx";
    qrsig?: string;
    ptqrtoken?: string | number;
    uuid?: string;
    guid?: string;
  };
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
    "id" | "provider" | "authorizationStatus" | "credentialVersion"
  > & { credential: string };
}

export interface PlatformCredential {
  provider: MusicProvider;
  credential: string;
}

export interface RecommendationResult {
  sections: {
    key: RecommendSectionKey;
    items: Track[];
    error?: ApiErrorBody;
  }[];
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
  backupUrls?: string[];
  headers: Record<string, string>;
  expiresAt: string;
  durationMs: number | null;
  quality?: import("../lib/playbackQuality").PlaybackQuality;
  preview?: boolean;
}

export type MediaSource = Omit<
  PlatformSource,
  "url" | "backupUrls" | "headers"
> & {
  mediaUrl: string;
};
export type { TimedLyricLine };

export interface AvatarCrop {
  x: number;
  y: number;
  zoom: number;
  rotation: number;
}
export interface SiteProfile {
  accountId: string;
  nickname: string | null;
  avatarUrl: string | null;
  avatarAssetId: string | null;
  avatarOriginalAssetId: string | null;
  avatarCrop: AvatarCrop | null;
}
export type ProfilePatch = Partial<
  Pick<
    SiteProfile,
    "nickname" | "avatarAssetId" | "avatarOriginalAssetId" | "avatarCrop"
  >
>;
export interface ProfileImport {
  provider: MusicProvider;
  nickname: boolean;
  avatar: boolean;
}

export interface Notice {
  message: string;
  tone?: "info" | "warning" | "error";
  action?: { label: string; run: () => void };
}

export type DiscoveryProvider = MusicProvider;
export type SearchHistory = { items: string[] };
export interface SearchQuery {
  provider: DiscoveryProvider;
  q: string;
  limit?: number;
  cursor?: string | null;
}
