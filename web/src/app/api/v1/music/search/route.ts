import { requireSiteSession, withPlatformCredential } from '@/server/account/client'
import { invalidRequest } from '@/server/account/http'
import { search } from '@/server/platform'
import { musicRequest } from '@/server/music/http'
import { isDiscoveryProvider } from '@/shared/lib/musicProvider'

export async function GET(request: Request) {
  return musicRequest(request, async () => {
    const auth = await requireSiteSession(request)
    const params = new URL(request.url).searchParams
    const provider = params.get('provider')
    const size = params.get('limit')
    if (!isDiscoveryProvider(provider) ||
        (size !== null && !/^[1-9]\d?$/.test(size)) ||
        ['provider', 'q', 'limit', 'cursor'].some((name) => params.getAll(name).length > 1)) throw invalidRequest()
    const query = { provider, q: params.get('q') ?? '', cursor: params.get('cursor'), limit: size === null ? undefined : Number(size) }
    if (provider === 'qq' && auth.session.accounts.some(account => account.provider === 'qq' && account.authorizationStatus === 'AUTHORIZED')) {
      return withPlatformCredential(auth, provider, (binding) => search(query, binding))
    }
    return search(query)
  })
}
