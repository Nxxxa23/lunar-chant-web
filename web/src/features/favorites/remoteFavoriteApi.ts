import { requestJson } from '@/shared/api/browser'
import type { AccountContext } from '@/shared/contracts'

export async function readFavoriteTrackIds(account: AccountContext) {
  const { trackIds } = await requestJson<{ trackIds: string[] }>('/favorites', {
    account, cache: 'no-store',
  })
  return trackIds
}
