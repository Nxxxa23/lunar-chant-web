import { requestJson } from '@/shared/api/browser'
import type { AccountContext } from '@/shared/contracts'

export type AccountProfile = {
  accountId: string
  nickname: string | null
  avatarUrl: string | null
  avatarAssetId: string | null
}

export async function readAccountProfile(account: AccountContext, signal?: AbortSignal) {
  const profile = await requestJson<AccountProfile>('/me/profile', { account, signal, cache: 'no-store' })
  if (profile.accountId !== account.accountId) throw new Error('个人资料与当前账号不一致。')
  return profile
}
