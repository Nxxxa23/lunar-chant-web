'use client'

import { useEffect, useState } from 'react'
import { useSettingsStore } from '@/features/settings/settingsStore'
import { requestJson } from '@/shared/api/browser'
import { getErrorMessage } from '@/shared/lib/error'
import { getMusicProviderLabel } from '@/shared/lib/musicProvider'
import type { AccountContext, AccountSummary } from '@/shared/contracts'
import type { MusicMembership, QualityProvider } from '@/shared/lib/playbackQuality'
import { useAccountState } from './useAccountState'

type MembershipCheck = MusicMembership & { error?: string }
type CacheEntry = { request: Promise<MembershipCheck>; refreshAt: number }
type Memberships = Partial<Record<QualityProvider, MembershipCheck>>
const cachedMemberships = new WeakMap<AbortSignal, Map<string, CacheEntry>>()
const refreshInterval = 60_000

function readMembership(account: AccountContext, binding: AccountSummary, scope: AbortSignal) {
  const key = binding.id + ':' + binding.credentialVersion
  const cache = cachedMemberships.get(scope) ?? new Map<string, CacheEntry>()
  cachedMemberships.set(scope, cache)
  const existing = cache.get(key)
  if (existing && existing.refreshAt > Date.now()) return existing.request
  const entry: CacheEntry = {
    refreshAt: Date.now() + refreshInterval,
    request: requestJson<MusicMembership>('/music/membership?provider=' + binding.provider, {
      account, signal: scope, cache: 'no-store',
      headers: { 'X-Platform-Account-Id': binding.id, 'X-Credential-Version': binding.credentialVersion },
    }).then((membership) => {
      entry.refreshAt = Math.min(Date.now() + refreshInterval, membership.expiresAt ?? Infinity)
      return membership
    }).catch((error: unknown) => {
      entry.refreshAt = Date.now() + 5_000
      return { tier: 'unknown', error: getErrorMessage(error, '读取会员等级失败，请重试。', '查询' + getMusicProviderLabel(binding.provider) + '会员等级') }
    }),
  }
  cache.set(key, entry)
  return entry.request
}

export function useMusicMemberships() {
  const { session, isSwitching, generation, playerData } = useAccountState()
  const settingsReady = Boolean(playerData)
  const [result, setResult] = useState<{ session: typeof session; memberships: Memberships }>()
  useEffect(() => {
    if (!session.user || isSwitching) return
    const account = { accountId: session.user.id, revision: session.revision }
    let current = true
    function refresh() {
      for (const binding of session.accounts) {
        const provider = binding.provider
        if (binding.authorizationStatus !== 'AUTHORIZED') continue
        void readMembership(account, binding, generation).then((membership) => {
          if (!current || generation.aborted) return
          if (settingsReady && (provider !== 'qq' || membership.checkPerTrack !== undefined)) {
            useSettingsStore.getState().reconcilePlaybackQuality(provider, membership.tier)
          }
          setResult((previous) => ({ session, memberships: {
            ...(previous?.session === session ? previous.memberships : {}), [provider]: membership,
          } }))
        })
      }
    }
    refresh()
    window.addEventListener('focus', refresh)
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') refresh() }, refreshInterval)
    return () => {
      current = false
      window.removeEventListener('focus', refresh)
      window.clearInterval(timer)
    }
  }, [session, isSwitching, generation, settingsReady])
  return result?.session === session && !isSwitching ? result.memberships : {}
}
