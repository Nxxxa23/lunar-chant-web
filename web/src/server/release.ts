import 'server-only'
import type { ReleaseVersion } from '@/shared/contracts'
import pkg from '../../package.json'

export const release: ReleaseVersion = {
  version: pkg.version,
  buildId: process.env.LUNAR_BUILD_ID ?? 'development',
  releasedAt: process.env.LUNAR_RELEASED_AT ?? '1970-01-01T00:00:00.000Z',
}
