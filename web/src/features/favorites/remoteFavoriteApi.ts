import { requestJson } from '@/shared/api/browser'
import type { AccountContext, Track } from '@/shared/contracts'

export async function readFavoriteTrackIds(account: AccountContext, signal?: AbortSignal) {
  const { trackIds } = await requestJson<{ trackIds: string[] }>('/favorites', {
    account, signal, cache: 'no-store',
  })
  return trackIds
}

export function setTrackFavorite(account: AccountContext, track: Track, present: boolean) {
  return requestJson<{ trackId: string; present: boolean }>(`/favorites/${encodeURIComponent(track.id)}`, {
    account, method: 'PUT', json: { track, present },
  })
}
