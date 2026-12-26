import { musicAccount, musicRequest } from '@/server/music/http'
import { getKugouMembership } from '@/server/platform/kugouService'
import { getNeteaseMembership } from '@/server/platform/neteaseService'
import { PlatformError } from '@/server/platform/request'
import { isQualityProvider } from '@/shared/lib/playbackQuality'

export async function GET(request: Request) {
  return musicRequest(request, async () => {
    const provider = new URL(request.url).searchParams.get('provider')
    if (!isQualityProvider(provider)) throw new PlatformError(400, 'INVALID_PROVIDER', '该平台不支持查询会员等级')
    const { binding, withPlatform } = await musicAccount(request, provider)
    return withPlatform(({ credential }) => provider === 'netease'
      ? getNeteaseMembership(credential, binding.providerUserId)
      : getKugouMembership(credential))
  })
}
