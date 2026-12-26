import { loadRecommendations } from '@/server/music/recommendations'
import { musicRequest } from '@/server/music/http'

export async function GET(request: Request) {
  return musicRequest(request, () => loadRecommendations(request))
}
