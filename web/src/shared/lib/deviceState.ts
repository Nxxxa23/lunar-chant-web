import type { PlaybackState, PlaybackStateData, SessionView, Track, UiState, UiStateData, Versioned } from '@/shared/contracts'
import { notify } from '@/shared/api/notice'
import { trackId } from './trackContract'
import { normalizeUiState } from './uiState'

type User = NonNullable<SessionView['user']>
const storeName = 'snapshots'
let connection: Promise<IDBDatabase> | undefined

function openDatabase() {
  if (!connection) {
    connection = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('LunarChant.device', 1)
      request.onupgradeneeded = () => request.result.createObjectStore(storeName)
      request.onerror = () => reject(request.error)
      request.onsuccess = () => {
        const db = request.result
        db.onversionchange = db.onclose = () => { db.close(); connection = undefined }
        resolve(db)
      }
    }).catch((error) => { connection = undefined; throw error })
  }
  return connection
}

// 在同一事务内比对版本和写入。页面字段按最新值合并，队列只允许原版本的持有者更新。
async function access<T>(user: User, kind: 'playback' | 'ui', update?: (old: Versioned<T>) => T) {
  const db = await openDatabase()
  return new Promise<Versioned<T>>((resolve, reject) => {
    const key = [1, user.storageKey, user.id, kind]
    const tx = db.transaction(storeName, update ? 'readwrite' : 'readonly')
    const store = tx.objectStore(storeName)
    const read = store.get(key)
    let result: Versioned<T>
    tx.onabort = () => reject(tx.error)
    tx.oncomplete = () => resolve(result)
    read.onsuccess = () => {
      try {
        result = read.result ?? { version: 0, data: null }
        if (!Number.isSafeInteger(result.version) || result.version < 0) {
          if (!update) throw new Error('本地记录版本无效')
          result = { version: 0, data: null }
        }
        if (update) {
          result = { version: result.version + 1, data: update(result) }
          store.put(result, key)
        }
      } catch (error) { tx.abort(); reject(error) }
    }
  })
}

function validTrack(track: Track) {
  return track && ['netease','kugou','qq'].includes(track.provider) && typeof track.providerTrackKey === 'string' &&
    track.id === trackId(track.provider, track.providerTrackKey) && typeof track.title === 'string' &&
    Array.isArray(track.artists) && track.artists.every((name) => typeof name === 'string') &&
    (track.durationMs === null || Number.isFinite(track.durationMs) && track.durationMs >= 0) &&
    (track.coverUrl === null || typeof track.coverUrl === 'string') && track.providerData && typeof track.providerData === 'object'
}

export async function readDevicePlayback(user: User): Promise<PlaybackState> {
  let version = 0
  try {
    const record = await access<PlaybackStateData>(user, 'playback')
    version = record.version
    const d = record.data
    if (d === null || (Array.isArray(d.queue) && d.queue.every(validTrack) && (d.currentTrack === null || validTrack(d.currentTrack)) &&
      Number.isInteger(d.queueIndex) && d.queueIndex >= -1 && d.queueIndex < d.queue.length &&
      (d.queueIndex === -1 || d.queue[d.queueIndex].id === d.currentTrack?.id) &&
      Number.isSafeInteger(d.currentTimeMs) && d.currentTimeMs >= 0 && Number.isFinite(d.volume) && d.volume >= 0 && d.volume <= 1 &&
      typeof d.muted === 'boolean' && ['sequence','shuffle','repeat-one'].includes(d.mode))) return record
  } catch { /* 无法读库时仍可播放 */ }
  notify({ message: '未能恢复本机播放记录', tone: 'warning' })
  return { version, data: null }
}

export async function writeDevicePlayback(user: User, version: number, data: PlaybackStateData) {
  const saved = await access<PlaybackStateData>(user, 'playback', (current) => {
    if (current.version !== version) throw new Error('另一标签页已更新队列')
    return data
  })
  return saved.version
}

// 刷新可能中断尚未提交的 IndexedDB 事务。仅在离开页面时暂存未写完的筛选，
// 恢复时合并到最新记录，避免覆盖其他标签页的滚动位置和轮播索引。
function pendingKey(user: User) {
  return JSON.stringify(['LunarChant.pendingFilters', 1, user.storageKey, user.id])
}

function selectFilters(state: UiStateData) {
  const { favoriteFilter, searchProvider, rankingProvider, recommendProvider } = state
  return {
    ...(favoriteFilter && { favoriteFilter }),
    ...(searchProvider && { searchProvider }),
    ...(rankingProvider && { rankingProvider }),
    ...(recommendProvider && { recommendProvider }),
  }
}

function pendingFilters(user: User) {
  try {
    const raw = sessionStorage.getItem(pendingKey(user))
    if (raw) return selectFilters(normalizeUiState(JSON.parse(raw)))
  } catch { /* 禁用会话存储时仍可读取 IndexedDB */ }
  return {}
}

export async function readDeviceUi(user: User): Promise<UiState> {
  try {
    const filters = pendingFilters(user)
    if (Object.keys(filters).length) {
      const saved = await updateDeviceUi(user, (state) => ({ ...state, ...filters }))
      try { sessionStorage.removeItem(pendingKey(user)) } catch { /* 已写入 IndexedDB */ }
      return saved
    }
    const snapshot = await access<UiStateData>(user, 'ui')
    return { ...snapshot, data: snapshot.data && normalizeUiState(snapshot.data) }
  } catch {
    notify({ message: '未能恢复本机浏览位置', tone: 'warning' })
    return { version: 0, data: null }
  }
}

export function updateDeviceUi(user: User, patch: (old: UiStateData) => UiStateData) {
  function onHide(event: PageTransitionEvent) {
    if (event.persisted) return
    const filters = selectFilters(patch({ scrollMemory: {} }))
    if (!Object.keys(filters).length) return
    try {
      sessionStorage.setItem(pendingKey(user), JSON.stringify({ ...pendingFilters(user), ...filters }))
    } catch { /* 会话存储不可用 */ }
  }
  if (typeof window !== 'undefined') window.addEventListener('pagehide', onHide)
  return access<UiStateData>(user, 'ui', (snapshot) => normalizeUiState(patch(normalizeUiState(snapshot.data))))
    .finally(() => {
      if (typeof window !== 'undefined') window.removeEventListener('pagehide', onHide)
    })
}
