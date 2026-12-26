import type { AppBackgroundConfig } from './background'
import type { QualityPreferences } from '../lib/playbackQuality'

export type AppThemeMode = 'day' | 'night'
export type LegacyPlayerBackgroundKind = 'theme-gradient' | 'static-orbs' | 'dynamic-orbs' | 'spectrum-bars'
export type PlayerBackgroundMode = 'orbs' | 'custom'
export type PlayerOrbMode = 'static' | 'dynamic'
export type CoverShape = 'circle' | 'square'
export type PlayerLayout = 'cover-left' | 'lyrics-left'
export type SpectrumColorMode = 'static' | 'dynamic'
export type SpectrumMotionMode = 'soft' | 'electronic'
export type LyricFontFamily = 'default' | 'serif' | 'rounded' | 'mono' | 'elegant'
export type LyricAssistMode = 'off' | 'translation' | 'romanization'
export type LyricMotionMode = 'highlight' | 'pop'

export interface AppearanceSettings {
  themeMode: AppThemeMode
  textColor: string
  mutedTextColor: string
  accentColor: string
  background: AppBackgroundConfig
}

export interface PlayerPageSettings {
  lyricFontSize: number
  lyricFontFamily: LyricFontFamily
  lyricLineHeight: number
  lyricSyncOffsetMs: number
  lyricAssistMode: LyricAssistMode
  lyricMotionMode: LyricMotionMode
  lyricRippleEnabled: boolean
  lyricColor: string
  lyricActiveColor: string
  progressColor: string
  spectrumColor: string
  spectrumColorMode: SpectrumColorMode
  spectrumOpacity: number
  spectrumMaxHeight: number
  spectrumMotion: SpectrumMotionMode
  backgroundMode: PlayerBackgroundMode
  orbMode: PlayerOrbMode
  showSpectrum: boolean
  background: AppBackgroundConfig
  coverShape: CoverShape
  coverSpin: boolean
  layout: PlayerLayout
}

export interface PersistedSettingsState {
  appearance: AppearanceSettings
  player: PlayerPageSettings
  playbackQuality?: QualityPreferences
}
