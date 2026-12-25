import { requireActiveAccount } from '@/server/account/client'
import { musicRequest } from '@/server/music/http'
import { checkRange, getMediaTicket, streamMedia } from '@/server/music/media'
import { rejectedPlatformCredential } from '@/server/platform/request'

export async function GET(request: Request, context: RouteContext<'/api/v1/media/audio/[ticket]'>) {
  return musicRequest(request, async (requestId) => {
    const { ticket: id } = await context.params
    const account = await requireActiveAccount(request, { allowMissingAccountHeaders: true })
    if (account.session.activeAccount?.authorizationStatus !== 'AUTHORIZED') throw rejectedPlatformCredential()
    const ticket = getMediaTicket(id, account)
    const range = checkRange(request.headers.get('Range'))
    return streamMedia(ticket, range, request.signal, requestId)
  })
}
