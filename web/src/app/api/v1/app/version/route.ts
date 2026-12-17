import { release } from '@/server/release'

export function GET() {
  return Response.json(release, { headers: { 'Cache-Control': 'no-store' } })
}
