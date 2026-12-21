import { ApiError, requestJson } from '@/shared/api/browser'
import type { AccountContext, SettingsData, UiStateData, Versioned } from '@/shared/contracts'
import { defaultCloudSettings, normalizeCloudSettings } from '@/shared/lib/settingsState'
import { defaultUiState, normalizeUiState } from '@/shared/lib/uiState'
import { normalizeSettingsSnapshot, normalizeUiSnapshot, readSettings, readUiState, settingsPath, uiStatePath } from './accountPreferenceApi'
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

const saveUiState = serialize(
  uiStatePath, defaultUiState, readUiState, normalizeUiState, normalizeUiSnapshot,
  () => accountStore.getState().playerData?.uiState,
  (account, value) => accountStore.getState().publishPreference(account, 'uiState', value),
)

function changedFields<T extends object>(previous: T, next: T) {
  return Object.fromEntries(Object.entries(next).filter(([key, value]) => !Object.is(previous[key as keyof T], value))) as Partial<T>
}

const legacyPlayerDrafts = new WeakMap<AbortSignal, SettingsData['player']>()
const legacyIndexes = new WeakMap<AbortSignal, UiStateData['recommendActiveIndexes']>()

export async function saveSettingsPatch(account: AccountContext, patch: Patch<SettingsData> | SettingsData) {
  const signal = accountGeneration(account)
  if (typeof patch === 'function') return saveSettings(account, signal, patch)

  // B端当前传入完整的播放器视图，从连续提交的草稿提取本次改动。
  const previous = legacyPlayerDrafts.get(signal) ?? accountStore.getState().playerData?.settings.data?.player ?? defaultCloudSettings.player
  const { background: previousBackground, ...previousFields } = previous
  const { background: nextBackground, ...nextFields } = patch.player
  const fields = changedFields(previousFields, nextFields)
  const background = changedFields(previousBackground, nextBackground)
  legacyPlayerDrafts.set(signal, patch.player)
  const saved = await saveSettings(account, signal, (data) => ({
    ...data, player: { ...data.player, ...fields, background: { ...data.player.background, ...background } },
  }))
  if (legacyPlayerDrafts.get(signal) === patch.player && saved.data) legacyPlayerDrafts.set(signal, saved.data.player)
  return saved
}

export async function saveUiStatePatch(account: AccountContext, patch: Patch<UiStateData> | UiStateData) {
  const signal = accountGeneration(account)
  if (typeof patch === 'function') return saveUiState(account, signal, patch)

  // 推荐页传入完整视图，滚动位置仍由滚动记忆的字段更新维护。
  const previous = legacyIndexes.get(signal) ?? accountStore.getState().playerData?.uiState.data?.recommendActiveIndexes ?? defaultUiState.recommendActiveIndexes
  const changes = changedFields(previous, patch.recommendActiveIndexes)
  legacyIndexes.set(signal, patch.recommendActiveIndexes)
  return saveUiState(account, signal, (data) => ({
    ...data, recommendActiveIndexes: { ...data.recommendActiveIndexes, ...changes },
  }))
}
