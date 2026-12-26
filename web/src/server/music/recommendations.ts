import 'server-only'

import { recommendations } from '@/server/platform'
import type { RecommendationResult } from '@/shared/contracts'
import { invalidRequest } from '@/server/account/http'
import { musicAccount } from './http'

const cache = new Map<string, { expires: number; result: RecommendationResult }>()
const lifetime = 5 * 60_000
const capacity = 128

export async function loadRecommendations(request: Request) {
  if (new URL(request.url).searchParams.getAll('provider').length !== 1) throw invalidRequest()
  const { auth, binding, withPlatform } = await musicAccount(request)
  const key = JSON.stringify([auth.accountId, binding.provider, binding.id, binding.credentialVersion])
  const entry = cache.get(key)
  if (entry && entry.expires > Date.now()) return entry.result

  const result = await withPlatform((credential) => recommendations(credential, auth.requestId))
  if (!request.signal.aborted && result.sections.every((section) => !section.error) && result.sections.some((section) => section.items.length)) {
    const now = Date.now()
    for (const [id, value] of cache) {
      if (value.expires <= now || cache.size >= capacity) cache.delete(id)
    }
    cache.set(key, { expires: now + lifetime, result })
  }
  return result
}
