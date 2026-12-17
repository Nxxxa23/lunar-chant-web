import { requireActiveAccount } from '@/server/account/client'
import { musicRequest } from '@/server/music/http'
import { checkRange, getMediaTicket, streamMedia } from '@/server/music/media'

export async function GET(request: Request, context: RouteContext<'/api/v1/media/audio/[ticket]'>) {
  return musicRequest(request, async (requestId) => {
    const { ticket: id } = await context.params
    const account = await requireActiveAccount(request, { allowMissingAccountHeaders: true })
    const ticket = getMediaTicket(id, account)
    const range = checkRange(request.headers.get('Range'))
    return streamMedia(ticket, range, request.signal, requestId)
  })
}
