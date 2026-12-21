'use client'

import { uploadAccountAsset } from '@/features/auth/accountPreferenceApi'
import { accountGeneration, accountStore, useAccountState } from '@/features/auth/useAccountState'
import { requestJson } from '@/shared/api/browser'
import type { AccountContext } from '@/shared/contracts'
import type { AccountProfile } from './profileApi'

type ProfileView = { nickname: string; avatarDataUrl: string | null }
const pendingOperations = new WeakMap<AbortSignal, Promise<void>>()

export function useProfileStore<T>(select: (view: ProfileView) => T): T {
  const { session, isHydrated, isSwitching, profile } = useAccountState()
  const account = isHydrated && !isSwitching ? session.activeAccount : null
  const current = account && profile?.accountId === account.id ? profile : null
  return select({
    nickname: current?.nickname ?? account?.nickname ?? '月下旅人',
    avatarDataUrl: account?.provider === 'kugou' && current?.avatarAssetId ? current.avatarUrl : null,
  })
}

async function runProfileOperation(account: AccountContext, run: (signal: AbortSignal) => Promise<void>) {
  const signal = accountGeneration(account)
  const operation = (pendingOperations.get(signal) ?? Promise.resolve()).then(() => {
    signal.throwIfAborted()
    return run(signal)
  })
  pendingOperations.set(signal, operation.catch(() => {}))
  await operation
}

async function patchProfile(account: AccountContext, signal: AbortSignal, patch: { nickname?: string; avatarAssetId?: string }) {
  const profile = await requestJson<AccountProfile>('/me/profile', { account, signal, method: 'PATCH', json: patch })
  signal.throwIfAborted()
  if (profile.accountId !== account.accountId) throw new Error('个人资料与当前账号不一致。')
  accountStore.getState().publishProfile(account, profile)
}

export function saveProfileNickname(account: AccountContext, nickname: string) {
  return runProfileOperation(account, (signal) => patchProfile(account, signal, { nickname }))
}

export function saveProfileAvatar(account: AccountContext, file: File) {
  return runProfileOperation(account, async (signal) => {
    const asset = await uploadAccountAsset(account, 'avatar', file, signal)
    signal.throwIfAborted()
    await patchProfile(account, signal, { avatarAssetId: asset.assetId })
  })
}
