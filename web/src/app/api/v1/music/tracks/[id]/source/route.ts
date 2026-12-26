import { resolveSource } from '@/server/platform'
import { accountTrack, musicRequest } from '@/server/music/http'
import { createMediaTicket } from '@/server/music/media'

export async function POST(request: Request, context: RouteContext<'/api/v1/music/tracks/[id]/source'>) {
  return musicRequest(request, async (requestId) => {
    const { id } = await context.params
    const { auth, binding, withPlatform, track, quality } = await accountTrack(request, id, requestId)
    const source = await withPlatform((platform) => resolveSource({ ...platform, track, quality, neteaseVip: binding.vip }))
    return createMediaTicket(auth, track.id, track.provider, source)
  })
}
