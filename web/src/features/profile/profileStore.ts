'use client'

import { uploadAccountAsset } from '@/features/auth/accountPreferenceApi'
import { accountGeneration, accountStore, useAccountState } from '@/features/auth/useAccountState'
import { requestJson } from '@/shared/api/browser'
import type { AccountContext, AvatarCrop, ProfileImport, ProfilePatch } from '@/shared/contracts'
import type { AccountProfile } from './profileApi'

type ProfileView = { nickname: string; avatarDataUrl: string | null }
const pendingOperations = new WeakMap<AbortSignal, Promise<void>>()

export function useProfileStore<T>(select: (view: ProfileView) => T): T {
  const { session, isHydrated, isSwitching, profile } = useAccountState()
  const account = isHydrated && !isSwitching ? session.user : null
  const current = account && profile?.accountId === account.id ? profile : null
  return select({
    nickname: current?.nickname ?? account?.username ?? '月下旅人',
    avatarDataUrl: current?.avatarAssetId ? current.avatarUrl : null,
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

async function patchProfile(account: AccountContext, signal: AbortSignal, patch: ProfilePatch | ProfileImport, bindingRevision?: number) {
  const importing = 'provider' in patch
  const profile = await requestJson<AccountProfile>(importing ? '/me/profile/import' : '/me/profile', {
    headers: bindingRevision === undefined ? undefined : { 'X-Binding-Revision': String(bindingRevision) },
    account, signal, method: importing ? 'POST' : 'PATCH', json: patch,
  })
  signal.throwIfAborted()
  if (profile.accountId !== account.accountId) throw new Error('个人资料与当前账号不一致。')
  accountStore.getState().publishProfile(account, profile)
}

export function saveProfileNickname(account: AccountContext, nickname: string) {
  return runProfileOperation(account, (signal) => patchProfile(account, signal, { nickname }))
}

export function saveProfileAvatar(account: AccountContext, file: File, original: File | string, crop: AvatarCrop) {
  return runProfileOperation(account, async (signal) => {
    const avatarOriginalAssetId = typeof original === 'string' ? original
      : (await uploadAccountAsset(account, 'avatar', original, signal)).assetId
    signal.throwIfAborted()
    const { assetId } = await uploadAccountAsset(account, 'avatar', file, signal)
    signal.throwIfAborted()
    await patchProfile(account, signal, { avatarAssetId: assetId, avatarOriginalAssetId, avatarCrop: crop })
  })
}

export function importProfile(account: AccountContext, options: ProfileImport) {
  const { bindingRevision } = accountStore.getState().session
  return runProfileOperation(account, (signal) => patchProfile(account, signal, options, bindingRevision))
}
