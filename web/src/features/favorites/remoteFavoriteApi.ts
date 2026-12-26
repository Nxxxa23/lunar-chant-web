import { requestJson } from '@/shared/api/browser'
import { notify } from '@/shared/api/notice'
import { accountStore, getAccountContext } from '@/features/auth/useAccountState'
import type { Track } from '@/shared/contracts'

type Pending = { confirmed: boolean; latest: boolean; tail: Promise<void> }
const queues = new WeakMap<AbortSignal, Map<string, Pending>>()

function showFavorite(track: Track, present: boolean) {
  const account = getAccountContext()
  if (!account) return
  const { favoriteTracks, publishFavorites } = accountStore.getState()
  const others = favoriteTracks.filter((item) => item.id !== track.id)
  publishFavorites(account, present ? [track, ...others] : others)
}

export async function toggleFavorite(track: Track) {
  const account = getAccountContext()
  if (!account) return
  const { generation, favoriteTrackIds } = accountStore.getState()
  const queuesForUser = queues.get(generation) ?? new Map<string, Pending>()
  queues.set(generation, queuesForUser)
  const liked = favoriteTrackIds.includes(track.id)
  const pending = queuesForUser.get(track.id) ?? { confirmed: liked, latest: liked, tail: Promise.resolve() }
  queuesForUser.set(track.id, pending)
  const present = !pending.latest
  pending.latest = present
  showFavorite(track, present)
  const write = pending.tail.then(async () => {
    if (generation.aborted) return
    try {
      await requestJson('/favorites/' + encodeURIComponent(track.id), {
        account, method: 'PUT', json: { present, track }, signal: generation,
      })
      pending.confirmed = present
      if (generation.aborted || pending.tail !== write) return
      showFavorite(track, present)
      if (!present) notify({ message: '已从「喜欢」移除', action: { label: '撤销', run() {
        if (!generation.aborted && !accountStore.getState().favoriteTrackIds.includes(track.id)) void toggleFavorite(track)
      } } })
    } catch {
      if (!generation.aborted && pending.tail === write) {
        showFavorite(track, pending.confirmed)
        notify({ message: '未能保存喜欢状态，请重试', tone: 'error' })
      }
    } finally {
      if (pending.tail === write) queuesForUser.delete(track.id)
    }
  })
  pending.tail = write
  return write
}
