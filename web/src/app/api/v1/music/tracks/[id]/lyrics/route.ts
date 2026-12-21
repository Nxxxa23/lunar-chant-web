import { lyrics } from '@/server/platform'
import { accountTrack, musicRequest } from '@/server/music/http'

async function handle(request: Request, context: RouteContext<'/api/v1/music/tracks/[id]/lyrics'>) {
  return musicRequest(request, async (requestId) => {
    const { id } = await context.params
    const { platform, track } = await accountTrack(request, id, requestId)
    return lyrics({ ...platform, track })
  })
}

export { handle as GET, handle as POST }
