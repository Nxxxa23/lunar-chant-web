import { musicAccount, musicRequest } from '@/server/music/http'
import { getKugouMembership } from '@/server/platform/kugouService'
import { getNeteaseMembership } from '@/server/platform/neteaseService'
import { getQqMembership } from '@/server/platform/qqMembership'
import { PlatformError } from '@/server/platform/request'

export async function GET(request: Request) {
  return musicRequest(request, async () => {
    const provider = new URL(request.url).searchParams.get('provider')
    if (provider !== 'netease' && provider !== 'kugou' && provider !== 'qq') throw new PlatformError(400, 'INVALID_PROVIDER', '该平台不支持查询会员等级')
    const { binding, withPlatform } = await musicAccount(request, provider)
    return withPlatform(({ credential }) => {
      if (provider === 'netease') return getNeteaseMembership(credential, binding.providerUserId)
      if (provider === 'kugou') return getKugouMembership(credential)
      return getQqMembership(credential, binding.providerUserId)
    })
  })
}
