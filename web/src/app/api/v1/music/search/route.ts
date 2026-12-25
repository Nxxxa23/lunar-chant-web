import { search } from '@/server/platform'
import { musicAccount, musicRequest } from '@/server/music/http'

export async function GET(request: Request) {
  return musicRequest(request, async () => {
    const { withPlatform } = await musicAccount(request)
    const params = new URL(request.url).searchParams
    const size = params.get('limit')
    return withPlatform((platform) => search({ ...platform, q: params.get('q') ?? '', cursor: params.get('cursor'), limit: size === null ? undefined : Number(size) }))
  })
}
