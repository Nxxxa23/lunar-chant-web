import type { SettingsData } from '@/shared/contracts'
import type {
  AppThemeMode,
  AppearanceSettings,
  LegacyPlayerBackgroundKind,
  PersistedSettingsState,
  PlayerPageSettings,
} from '../types/settings'
import type { AppBackgroundConfig } from '../types/background'
import { getQualityOption } from './playbackQuality'

export const defaultBackground: AppBackgroundConfig = {
  mode: 'default',
  videoPath: null,
  imagePath: null,
  opacity: 0.42,
  blur: 0,
  fit: 'cover',
  playback: 'loop',
}

export const themePresets: Record<AppThemeMode, Pick<AppearanceSettings, 'textColor' | 'mutedTextColor' | 'accentColor'>> = {
  night: {
    textColor: '#f6f7fb',
    mutedTextColor: '#a6abb7',
    accentColor: '#f6f7fb',
  },
  day: {
    textColor: '#101827',
    mutedTextColor: '#526070',
    accentColor: '#25639a',
  },
}

export const defaultPlayerColors: Pick<PlayerPageSettings, 'lyricColor' | 'lyricActiveColor' | 'progressColor' | 'spectrumColor'> = {
  lyricColor: 'rgba(255,255,255,0.34)',
  lyricActiveColor: '#ffffff',
  progressColor: '#ffffff',
  spectrumColor: '#ffffff',
}

export const defaultSettingsState: PersistedSettingsState = {
  appearance: {
    themeMode: 'night',
    textColor: '#f6f7fb',
    mutedTextColor: '#a6abb7',
    accentColor: '#f6f7fb',
    background: defaultBackground,
  },
  player: {
    lyricFontSize: 30,
    lyricFontFamily: 'default',
    lyricLineHeight: 50,
    lyricSyncOffsetMs: 100,
    lyricAssistMode: 'translation',
    lyricMotionMode: 'highlight',
    lyricRippleEnabled: true,
    lyricColor: defaultPlayerColors.lyricColor,
    lyricActiveColor: defaultPlayerColors.lyricActiveColor,
    progressColor: defaultPlayerColors.progressColor,
    spectrumColor: defaultPlayerColors.spectrumColor,
    spectrumColorMode: 'static',
    spectrumOpacity: 0.82,
    spectrumMaxHeight: 0.88,
    spectrumMotion: 'soft',
    backgroundMode: 'orbs',
    orbMode: 'dynamic',
    showSpectrum: false,
    background: defaultBackground,
    coverShape: 'circle',
    coverSpin: true,
    layout: 'cover-left',
  },
}

export function normalizeSettingsState(value: unknown): PersistedSettingsState {
  if (!isRecord(value)) {
    return defaultSettingsState
  }

  const appearance = normalizeAppearanceSettings({
    ...defaultSettingsState.appearance,
    ...(isRecord(value.appearance) && value.appearance.themeMode === 'day' ? themePresets.day : {}),
    ...(isRecord(value.appearance) ? value.appearance : {}),
    background: {
      ...defaultSettingsState.appearance.background,
      ...(isRecord(value.appearance) && isRecord(value.appearance.background) ? value.appearance.background : {}),
    },
  })

  const player = normalizePlayerSettings({
    ...defaultSettingsState.player,
    ...(isRecord(value.player) ? value.player : {}),
    background: normalizeBackgroundSettings({
      ...defaultSettingsState.player.background,
      ...(isRecord(value.player) && isRecord(value.player.background) ? value.player.background : {}),
    }),
  })

  const quality = isRecord(value.playbackQuality) ? value.playbackQuality : {}
  const netease = getQualityOption('netease', quality.netease)?.id
  const kugou = getQualityOption('kugou', quality.kugou)?.id
  const qq = getQualityOption('qq', quality.qq)?.id
  return { appearance, player, ...(netease || kugou || qq ? { playbackQuality: { netease, kugou, qq } } : {}) }
}

export function normalizeAppearanceSettings(appearance: AppearanceSettings): AppearanceSettings {
  const preset = themePresets[appearance.themeMode] ?? themePresets.night
  const legacyAccents = new Set(['#ff7a1a', '#ff8f3d'])
  if (appearance.themeMode === 'day' && appearance.textColor === preset.textColor && appearance.mutedTextColor === preset.mutedTextColor) {
    legacyAccents.add('#8b95a5')
  }

  return {
    ...appearance,
    background: normalizeBackgroundSettings(appearance.background),
    accentColor: typeof appearance.accentColor !== 'string' || legacyAccents.has(appearance.accentColor.toLowerCase()) ? preset.accentColor : appearance.accentColor,
  }
}

export function normalizeBackgroundSettings(background: AppBackgroundConfig): AppBackgroundConfig {
  return background.mode === 'video' ? defaultBackground : background
}

export function normalizePlayerSettings(player: PlayerPageSettings & { backgroundKind?: LegacyPlayerBackgroundKind }): PlayerPageSettings {
  const legacyMap: Record<LegacyPlayerBackgroundKind, Pick<PlayerPageSettings, 'backgroundMode' | 'orbMode' | 'showSpectrum'>> = {
    'theme-gradient': { backgroundMode: 'orbs', orbMode: 'dynamic', showSpectrum: false },
    'static-orbs': { backgroundMode: 'orbs', orbMode: 'static', showSpectrum: false },
    'dynamic-orbs': { backgroundMode: 'orbs', orbMode: 'dynamic', showSpectrum: false },
    'spectrum-bars': { backgroundMode: 'orbs', orbMode: 'dynamic', showSpectrum: true },
  }
  const nextPlayer = { ...player }
  const migrated = player.backgroundKind ? legacyMap[player.backgroundKind] : null

  delete nextPlayer.backgroundKind

  return {
    ...nextPlayer,
    ...(migrated ?? {}),
    backgroundMode: String(nextPlayer.backgroundMode) === 'theme' ? 'orbs' : nextPlayer.backgroundMode,
    lyricAssistMode: normalizeLyricAssistMode(nextPlayer),
    lyricMotionMode: normalizeLyricMotionMode(nextPlayer),
    lyricRippleEnabled: typeof nextPlayer.lyricRippleEnabled === 'boolean' ? nextPlayer.lyricRippleEnabled : defaultSettingsState.player.lyricRippleEnabled,
    lyricColor: normalizeLegacyPlayerColor(nextPlayer.lyricColor, defaultPlayerColors.lyricColor),
    lyricActiveColor: normalizeLegacyPlayerColor(nextPlayer.lyricActiveColor, defaultPlayerColors.lyricActiveColor),
    progressColor: normalizeLegacyPlayerColor(nextPlayer.progressColor, defaultPlayerColors.progressColor),
    spectrumColor: normalizeLegacyPlayerColor(nextPlayer.spectrumColor, defaultPlayerColors.spectrumColor),
  }
}

function normalizeLyricAssistMode(player: PlayerPageSettings & { showLyricTranslation?: boolean }) {
  if (player.lyricAssistMode === 'off' || player.lyricAssistMode === 'translation' || player.lyricAssistMode === 'romanization') {
    return player.lyricAssistMode
  }

  return player.showLyricTranslation === false ? 'off' : defaultSettingsState.player.lyricAssistMode
}

function normalizeLyricMotionMode(player: PlayerPageSettings) {
  return player.lyricMotionMode === 'pop' ? player.lyricMotionMode : defaultSettingsState.player.lyricMotionMode
}

function normalizeLegacyPlayerColor(color: string, fallbackColor: string) {
  const oldThemeManagedPlayerColors = new Set(['#526070', '#101827', '#d9dde8'])

  return typeof color !== 'string' || oldThemeManagedPlayerColors.has(color.toLowerCase()) ? fallbackColor : color
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function accountAssetUrl(assetId: string) {
  return `/api/v1/me/assets/${encodeURIComponent(assetId)}`
}

function cloudBackground(background: AppBackgroundConfig & { assetId?: unknown }) {
  const assetId = background.mode === 'image' && typeof background.assetId === 'string' && background.assetId
    ? background.assetId : null
  return {
    ...(background.mode === 'image' && !assetId ? defaultBackground : background),
    assetId, imagePath: null, videoPath: null,
  }
}

export function normalizeCloudSettings(value: unknown): SettingsData {
  const settings = normalizeSettingsState(value)
  return {
    ...settings,
    appearance: { ...settings.appearance, background: cloudBackground(settings.appearance.background) },
    player: { ...settings.player, background: cloudBackground(settings.player.background) },
  }
}

export const defaultCloudSettings = normalizeCloudSettings(null)

export function settingsForDisplay(settings: SettingsData): PersistedSettingsState {
  const displayBackground = (background: SettingsData['appearance']['background']) => ({
    ...background,
    imagePath: background.assetId ? accountAssetUrl(background.assetId) : null,
  })
  return {
    ...settings,
    appearance: { ...settings.appearance, background: displayBackground(settings.appearance.background) },
    player: { ...settings.player, background: displayBackground(settings.player.background) },
  }
}
