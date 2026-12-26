import { ApiError, requestJson } from '@/shared/api/browser'
import type { AccountContext, SettingsData, UiStateData, Versioned } from '@/shared/contracts'
import { defaultCloudSettings, normalizeCloudSettings } from '@/shared/lib/settingsState'
import { defaultUiState } from '@/shared/lib/uiState'
import { normalizeSettingsSnapshot, readSettings, settingsPath } from './accountPreferenceApi'
import { updateDeviceUi } from '@/shared/lib/deviceState'
import { notify } from '@/shared/api/notice'
import { accountGeneration, accountStore } from './useAccountState'

type Patch<T> = (data: T) => T

function serialize<T>(
  path: string,
  defaults: T,
  read: (account: AccountContext, signal: AbortSignal) => Promise<Versioned<T>>,
  normalize: (data: T) => T,
  normalizeSnapshot: (snapshot: Versioned<T>) => Versioned<T>,
  current: () => Versioned<T> | undefined,
  publish: (account: AccountContext, snapshot: Versioned<T>) => void,
) {
  const queues = new WeakMap<AbortSignal, Promise<unknown>>()
  return (account: AccountContext, signal: AbortSignal, patch: Patch<T>) => {
    const task = (queues.get(signal) ?? Promise.resolve()).then(async () => {
      signal.throwIfAborted()
      let snapshot = current() ?? await read(account, signal)
      for (let attempt = 0; ; attempt++) {
        signal.throwIfAborted()
        const data = normalize(patch(snapshot.data ?? defaults))
        try {
          const saved = normalizeSnapshot(await requestJson<Versioned<T>>(path, {
            account, signal, method: 'PUT', json: { version: snapshot.version, data },
          }))
          signal.throwIfAborted()
          publish(account, saved)
          return saved
        } catch (error) {
          if (!(error instanceof ApiError) || error.code !== 'STATE_VERSION_CONFLICT' || attempt === 2) throw error
          signal.throwIfAborted()
          snapshot = await read(account, signal)
        }
      }
    })
    queues.set(signal, task.catch(() => {}))
    return task
  }
}

const saveSettings = serialize(
  settingsPath, defaultCloudSettings, readSettings, normalizeCloudSettings, normalizeSettingsSnapshot,
  () => accountStore.getState().playerData?.settings,
  (account, value) => accountStore.getState().publishPreference(account, 'settings', value),
)

async function saveUiState(account: AccountContext, signal: AbortSignal, patch: Patch<UiStateData>) {
  const { session } = accountStore.getState()
  signal.throwIfAborted()
  if (!session.user) throw new Error('请重新登录')
  let saved
  try {
    saved = await updateDeviceUi(session.user, patch)
  } catch {
    signal.throwIfAborted()
    notify({ message: '未能保存本机浏览位置', tone: 'warning' })
    const local = accountStore.getState().playerData?.uiState
    saved = { version: local?.version ?? 0, data: patch(local?.data ?? defaultUiState) }
  }
  signal.throwIfAborted()
  accountStore.getState().publishPreference(account, 'uiState', saved)
  return saved
}

export async function saveSettingsPatch(account: AccountContext, patch: Patch<SettingsData>) {
  return saveSettings(account, accountGeneration(account), patch)
}

export async function saveUiStatePatch(account: AccountContext, patch: Patch<UiStateData>) {
  return saveUiState(account, accountGeneration(account), patch)
}
