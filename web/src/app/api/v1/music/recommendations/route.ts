import { recommendations } from '@/server/platform'
import { musicAccount, musicRequest } from '@/server/music/http'

export async function GET(request: Request) {
  return musicRequest(request, async () => (await musicAccount(request)).withPlatform(recommendations))
}
