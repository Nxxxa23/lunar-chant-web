'use client'

import { createStore, useStore } from 'zustand'
import { isCurrentAccount, useAccountState } from '@/features/auth/useAccountState'
import { ApiError, requestJson } from '@/shared/api/browser'
import type { AccountContext } from '@/shared/contracts'

type AccountProfile = {
  accountId: string
  nickname: string | null
  avatarUrl: string | null
  avatarAssetId: string | null
}

type ProfileState = {
  scope: AccountContext | null
  profile: AccountProfile | null
}

type ProfileView = { nickname: string; avatarDataUrl: string | null }

const profileStore = createStore<ProfileState>(() => ({ scope: null, profile: null }))
const pendingOperations = new Map<string, Promise<void>>()

export function useProfileStore<T>(select: (view: ProfileView) => T): T {
  const { session, isHydrated, isSwitching } = useAccountState()
  const account = isHydrated && !isSwitching ? session.activeAccount : null
  const profile = useStore(profileStore, ({ scope, profile }) =>
    account && scope?.accountId === account.id && scope.revision === session.revision ? profile : null,
  )
  return select({
    nickname: profile?.nickname ?? account?.nickname ?? '月下旅人',
    avatarDataUrl: account?.provider === 'kugou' && profile?.avatarAssetId ? profile.avatarUrl : null,
  })
}

function requireCurrentAccount(account: AccountContext) {
  if (!isCurrentAccount(account)) throw new DOMException('当前账号已切换', 'AbortError')
}

function commitProfile(account: AccountContext, profile: AccountProfile) {
  requireCurrentAccount(account)
  if (profile.accountId !== account.accountId) throw new Error('个人资料与当前账号不一致。')
  profileStore.setState({ scope: account, profile })
}

function runProfileOperation(account: AccountContext, run: () => Promise<void>) {
  const key = `${account.accountId}:${account.revision}`
  const operation = (pendingOperations.get(key) ?? Promise.resolve()).then(() => {
    requireCurrentAccount(account)
    return run()
  })
  const settled = operation.catch(() => {})
  pendingOperations.set(key, settled)
  void settled.then(() => {
    if (pendingOperations.get(key) === settled) pendingOperations.delete(key)
  })
  return operation
}

export function loadAccountProfile(account: AccountContext, signal: AbortSignal) {
  return runProfileOperation(account, async () => {
    try {
      const profile = await requestJson<AccountProfile>('/me/profile', { account, signal, cache: 'no-store' })
      if (!signal.aborted) commitProfile(account, profile)
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 404)) throw error
    }
  })
}

async function patchProfile(account: AccountContext, patch: { nickname?: string; avatarAssetId?: string }) {
  const profile = await requestJson<AccountProfile>('/me/profile', { account, method: 'PATCH', json: patch })
  commitProfile(account, profile)
}

export function saveProfileNickname(account: AccountContext, nickname: string) {
  return runProfileOperation(account, () => patchProfile(account, { nickname }))
}

export function saveProfileAvatar(account: AccountContext, file: File) {
  return runProfileOperation(account, async () => {
    const body = new FormData()
    body.append('file', file)
    const asset = await requestJson<{ assetId: string }>('/me/assets/avatar', { account, method: 'POST', body })
    requireCurrentAccount(account)
    await patchProfile(account, { avatarAssetId: asset.assetId })
  })
}
