import { useRef, useState } from 'react'
import { saveSettingsPatch } from '@/features/auth/accountPreferenceActions'
import { requestJson } from '@/shared/api/browser'
import type { AccountContext, SettingsData } from '@/shared/contracts'
import { getErrorMessage } from '@/shared/lib/error'
import { defaultSettingsState } from '@/shared/lib/settingsState'
import type { AppBackgroundConfig } from '@/shared/types'
import { getPlaybackScope } from '../playbackPersistence'

type PlayerSettings = SettingsData['player']
type UploadedAsset = { assetId: string; url: string }
const defaultBackground = { ...defaultSettingsState.player.background, assetId: null }
const defaults: SettingsData = {
  appearance: { ...defaultSettingsState.appearance, background: { ...defaultSettingsState.appearance.background, assetId: null } },
  player: { ...defaultSettingsState.player, background: defaultBackground },
}

function selectImage() {
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = 'image/*'
  return new Promise<File | undefined>((resolve) => {
    input.addEventListener('change', () => resolve(input.files?.[0]), { once: true })
    input.addEventListener('cancel', () => resolve(undefined), { once: true })
    input.click()
  })
}

export function usePlayerPreferences(account: AccountContext | null, data: SettingsData | null | undefined) {
  const key = account ? account.accountId + ':' + account.revision : null
  const [draft, setDraft] = useState<{ key: string; player: PlayerSettings } | null>(null)
  const [error, setError] = useState<{ key: string | null; message: string } | null>(null)
  const latest = useRef<{ key: string; player: PlayerSettings } | null>(null)
  const cloud = data ?? defaults
  const stored = key && draft?.key === key ? draft.player : cloud.player
  const playerSettings = {
    ...stored,
    background: {
      ...stored.background,
      imagePath: stored.background.assetId ? '/api/v1/me/assets/' + encodeURIComponent(stored.background.assetId) : null,
    },
  }

  async function save(change: (current: PlayerSettings) => PlayerSettings) {
    if (!account || !key) {
      setError({ key, message: '请先登录音乐账号，再保存播放设置。' })
      return
    }
    const scope = getPlaybackScope()
    if (!scope || scope.account.accountId !== account.accountId || scope.account.revision !== account.revision) return

    const updated = { key, player: change(latest.current?.key === key ? latest.current.player : cloud.player) }
    latest.current = updated
    setDraft(updated)
    setError(null)
    try {
      const { data } = await saveSettingsPatch(account, { ...cloud, player: updated.player })
      if (latest.current !== updated || getPlaybackScope() !== scope || !data) return
      const confirmed = { key, player: data.player }
      latest.current = confirmed
      setDraft(confirmed)
    } catch (cause) {
      if (latest.current !== updated || getPlaybackScope() !== scope) return
      setError({ key, message: getErrorMessage(cause, '播放设置保存失败。') })
    }
  }

  async function chooseBackground() {
    if (!account) {
      setError({ key, message: '请先登录音乐账号，再上传背景。' })
      return
    }
    const scope = getPlaybackScope()
    const file = await selectImage()
    if (!file || getPlaybackScope() !== scope) return
    const payload = new FormData()
    payload.set('file', file)
    try {
      const { assetId } = await requestJson<UploadedAsset>('/me/assets/background', {
        account, method: 'POST', body: payload,
      })
      if (getPlaybackScope() !== scope) return
      await save((player) => ({
        ...player, backgroundMode: 'custom',
        background: { ...player.background, mode: 'image', assetId, imagePath: null, videoPath: null },
      }))
    } catch (cause) {
      if (getPlaybackScope() === scope) setError({ key, message: getErrorMessage(cause, '背景上传失败。') })
    }
  }

  return {
    playerSettings,
    settingsError: error?.key === key ? error?.message : undefined,
    chooseBackground,
    updatePlayerSetting<K extends keyof PlayerSettings>(field: K, value: PlayerSettings[K]) {
      void save((player) => ({ ...player, [field]: value }))
    },
    setPlayerBackground(patch: Partial<AppBackgroundConfig>) {
      void save((player) => ({ ...player, background: { ...player.background, ...patch } }))
    },
    clearBackground() {
      void save((player) => ({ ...player, backgroundMode: 'orbs', background: {
        ...player.background, mode: 'default', assetId: null, imagePath: null, videoPath: null,
      } }))
    },
    resetPlayerSettings() {
      void save(() => defaults.player)
    },
  }
}
