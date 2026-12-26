import { requestJson } from '@/shared/api/browser'
import type { AccountContext, SettingsData, Versioned } from '@/shared/contracts'
import { normalizeCloudSettings } from '@/shared/lib/settingsState'

export const settingsPath = '/me/settings'

export function normalizeSettingsSnapshot(snapshot: Versioned<SettingsData>): Versioned<SettingsData> {
  return { ...snapshot, data: snapshot.data === null ? null : normalizeCloudSettings(snapshot.data) }
}

export function readSettings(account: AccountContext, signal?: AbortSignal) {
  return requestJson<Versioned<SettingsData>>(settingsPath, { account, signal, cache: 'no-store' }).then(normalizeSettingsSnapshot)
}

export function uploadAccountAsset(account: AccountContext, kind: 'avatar' | 'background', file: File, signal?: AbortSignal) {
  const body = new FormData()
  body.set('file', file)
  return requestJson<{ assetId: string; url: string }>(`/me/assets/${kind}`, { account, method: 'POST', body, signal })
}
