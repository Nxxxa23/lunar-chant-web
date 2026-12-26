'use client'

import { useMemo } from 'react'
import { createStore, useStore } from 'zustand'
import { saveSettingsPatch } from '@/features/auth/accountPreferenceActions'
import { accountGeneration, accountStore, getAccountContext } from '@/features/auth/useAccountState'
import type { SettingsData } from '@/shared/contracts'
import { getErrorMessage } from '@/shared/lib/error'
import { defaultCloudSettings, settingsForDisplay, themePresets } from '@/shared/lib/settingsState'
import { allowedQuality, type MembershipTier, type PlaybackQuality, type QualityProvider } from '@/shared/lib/playbackQuality'
import type { AppThemeMode } from '@/shared/types'

export type {
  AppThemeMode, CoverShape, LyricAssistMode, LyricFontFamily, LyricMotionMode, PlayerBackgroundMode,
  PlayerLayout, PlayerOrbMode, SpectrumColorMode, SpectrumMotionMode,
} from '@/shared/types'

type SettingsChange = (settings: SettingsData) => SettingsData
type Preview = { signal: AbortSignal | null; pending: SettingsChange[]; error: string | null }

const emptyPreview: Preview = { signal: null, pending: [], error: null }
const preview = createStore(() => emptyPreview)

function changeSettings(change: SettingsChange) {
  const account = getAccountContext()
  if (!account) return
  const signal = accountGeneration(account)
  const old = preview.getState()
  // 每次操作有独立的身份，连续使用同一控件时也可以逐笔撤下预览。
  const patch = (data: SettingsData) => change(data)
  preview.setState({ signal, pending: [...(old.signal === signal ? old.pending : []), patch], error: null })

  function finish(error: string | null) {
    const current = preview.getState()
    if (signal.aborted || current.signal !== signal) return
    preview.setState({ pending: current.pending.filter((item) => item !== patch), error })
  }
  void saveSettingsPatch(account, patch).then(() => finish(null), (error: unknown) => {
    finish(getErrorMessage(error, '设置保存失败，请稍后重试。'))
  })
}

function setAppearance<K extends keyof SettingsData['appearance']>(key: K, value: SettingsData['appearance'][K]) {
  changeSettings((current) => ({ ...current, appearance: { ...current.appearance, [key]: value } }))
}

function setPlayer<K extends keyof SettingsData['player']>(key: K, value: SettingsData['player'][K]) {
  changeSettings((current) => ({ ...current, player: { ...current.player, [key]: value } }))
}

const actions = {
  setPlaybackQuality(provider: QualityProvider, quality: PlaybackQuality | undefined) {
    changeSettings((current) => ({ ...current, playbackQuality: { ...current.playbackQuality, [provider]: quality } }))
  },
  reconcilePlaybackQuality(provider: QualityProvider, tier: MembershipTier) {
    const selected = useSettingsStore.getState().playbackQuality?.[provider]
    if (!selected || allowedQuality(provider, selected, tier) === selected) return
    changeSettings((current) => {
      const quality = current.playbackQuality?.[provider]
      if (!quality) return current
      return { ...current, playbackQuality: { ...current.playbackQuality, [provider]: allowedQuality(provider, quality, tier) } }
    })
  },
  setThemeMode(themeMode: AppThemeMode) {
    if (useSettingsStore.getState().appearance.themeMode === themeMode) return
    changeSettings((current) => ({ ...current, appearance: { ...current.appearance, themeMode, ...themePresets[themeMode] } }))
  },
  setTextColor: (color: string) => setAppearance('textColor', color),
  setMutedTextColor: (color: string) => setAppearance('mutedTextColor', color),
  setAccentColor: (color: string) => setAppearance('accentColor', color),
  setGlobalBackground(background: Partial<SettingsData['appearance']['background']>) {
    changeSettings((current) => ({
      ...current, appearance: { ...current.appearance, background: { ...current.appearance.background, ...background } },
    }))
  },
  setPlayerBackground(background: Partial<SettingsData['player']['background']>) {
    changeSettings((current) => ({
      ...current, player: { ...current.player, background: { ...current.player.background, ...background } },
    }))
  },
  resetSettings: () => changeSettings(() => defaultCloudSettings),
  resetPlayerSettings: () => changeSettings((current) => ({ ...current, player: defaultCloudSettings.player })),
  setLyricFontSize: (value: SettingsData['player']['lyricFontSize']) => setPlayer('lyricFontSize', value),
  setLyricFontFamily: (value: SettingsData['player']['lyricFontFamily']) => setPlayer('lyricFontFamily', value),
  setLyricLineHeight: (value: SettingsData['player']['lyricLineHeight']) => setPlayer('lyricLineHeight', value),
  setLyricSyncOffsetMs: (value: SettingsData['player']['lyricSyncOffsetMs']) => setPlayer('lyricSyncOffsetMs', value),
  setLyricAssistMode: (value: SettingsData['player']['lyricAssistMode']) => setPlayer('lyricAssistMode', value),
  setLyricMotionMode: (value: SettingsData['player']['lyricMotionMode']) => setPlayer('lyricMotionMode', value),
  setLyricRippleEnabled: (value: SettingsData['player']['lyricRippleEnabled']) => setPlayer('lyricRippleEnabled', value),
  setLyricColor: (value: SettingsData['player']['lyricColor']) => setPlayer('lyricColor', value),
  setLyricActiveColor: (value: SettingsData['player']['lyricActiveColor']) => setPlayer('lyricActiveColor', value),
  setProgressColor: (value: SettingsData['player']['progressColor']) => setPlayer('progressColor', value),
  setSpectrumColor: (value: SettingsData['player']['spectrumColor']) => setPlayer('spectrumColor', value),
  setSpectrumColorMode: (value: SettingsData['player']['spectrumColorMode']) => setPlayer('spectrumColorMode', value),
  setSpectrumOpacity: (value: SettingsData['player']['spectrumOpacity']) => setPlayer('spectrumOpacity', value),
  setSpectrumMaxHeight: (value: SettingsData['player']['spectrumMaxHeight']) => setPlayer('spectrumMaxHeight', value),
  setSpectrumMotion: (value: SettingsData['player']['spectrumMotion']) => setPlayer('spectrumMotion', value),
  setPlayerBackgroundMode: (value: SettingsData['player']['backgroundMode']) => setPlayer('backgroundMode', value),
  setPlayerOrbMode: (value: SettingsData['player']['orbMode']) => setPlayer('orbMode', value),
  setShowSpectrum: (value: SettingsData['player']['showSpectrum']) => setPlayer('showSpectrum', value),
  setCoverShape: (value: SettingsData['player']['coverShape']) => setPlayer('coverShape', value),
  setCoverSpin: (value: SettingsData['player']['coverSpin']) => setPlayer('coverSpin', value),
  setPlayerLayout: (value: SettingsData['player']['layout']) => setPlayer('layout', value),
}

function settingsView(
  state: ReturnType<typeof accountStore.getState>,
  local: Preview,
) {
  const hasHydrated = state.isHydrated && !state.isSwitching
  const scope = hasHydrated && local.signal === state.generation ? local : emptyPreview
  const cloud = hasHydrated ? state.playerData?.settings.data ?? defaultCloudSettings : defaultCloudSettings
  const view = scope.pending.reduce((current, change) => change(current), cloud)
  return { ...settingsForDisplay(view), ...actions, hasHydrated, saveError: scope.error }
}

function useSettings<T>(select: (state: ReturnType<typeof settingsView>) => T): T {
  const state = useStore(accountStore)
  const local = useStore(preview)
  return select(useMemo(() => settingsView(state, local), [state, local]))
}

export const useSettingsStore = Object.assign(useSettings, {
  getState: () => settingsView(accountStore.getState(), preview.getState()),
})
