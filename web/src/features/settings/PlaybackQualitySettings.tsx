'use client'

import { LockKeyhole } from 'lucide-react'
import { useAccountState } from '@/features/auth/useAccountState'
import { useMusicMemberships } from '@/features/auth/useMusicMemberships'
import { allowedQuality, membershipLabels, qualityLocked, qualityOptions, type MembershipTier, type PlaybackQuality } from '@/shared/lib/playbackQuality'
import { cn } from '@/shared/lib/utils'
import { useSettingsStore } from './settingsStore'

const providers = [
  { key: 'netease', label: '网易云音乐' },
  { key: 'kugou', label: '酷狗音乐' },
] as const

export function PlaybackQualitySettings() {
  const { session } = useAccountState()
  const memberships = useMusicMemberships()
  const preferences = useSettingsStore((state) => state.playbackQuality)
  const setQuality = useSettingsStore((state) => state.setPlaybackQuality)

  return (
    <div className="grid gap-6 sm:grid-cols-2 sm:gap-8">
      {providers.map(({ key, label }) => {
        const binding = session.accounts.find((account) => account.provider === key)
        const authorized = binding?.authorizationStatus === 'AUTHORIZED'
        const membership = memberships[key]
        const tier = membership?.tier ?? 'unknown'
        const selected = preferences?.[key]
        const value = selected ? allowedQuality(key, selected, tier) : undefined
        const options: readonly { id: PlaybackQuality | undefined; label: string; tiers?: readonly MembershipTier[] }[] =
          [{ id: undefined, label: '自动' }, ...qualityOptions[key]]
        return (
          <fieldset key={key} className="min-w-0" disabled={!authorized}>
            <legend className="text-sm font-semibold">{label}</legend>
            <p className="mb-2 mt-1 text-xs text-app-muted">
              {authorized ? membership ? membershipLabels[tier] : '正在查询会员等级' : binding ? '需要重新授权' : '未绑定音乐账号'}
            </p>
            {membership?.error && <p role="alert" className="mb-2 break-words text-xs text-app-muted">{membership.error}</p>}
            <div className="flex flex-col gap-1">
              {options.map((option) => {
                const locked = option.id !== undefined && qualityLocked({ ...option, id: option.id }, tier)
                const checked = !locked && value === option.id
                return (
                  <label key={option.id ?? 'auto'} className={cn(
                    'flex min-h-10 items-center gap-3 rounded-app-lg border px-3 py-2 text-sm focus-within:border-app-accent',
                    checked && authorized ? 'border-app-border-strong bg-app-panel-strong' : 'border-transparent',
                    locked || !authorized ? 'text-app-muted' : 'cursor-pointer hover:bg-app-panel',
                  )}>
                    <span className="relative size-4 shrink-0">
                      <input type="radio" className={cn('absolute inset-0 size-4 appearance-none rounded-full border border-app-border-strong checked:border-app-accent checked:bg-app-accent checked:shadow-[inset_0_0_0_3px_var(--color-panel)] disabled:opacity-50', locked && 'opacity-0 disabled:opacity-0')} name={'playback-quality-' + key}
                        checked={authorized && checked} disabled={locked} onChange={() => setQuality(key, option.id)} />
                      {locked && <LockKeyhole aria-hidden="true" className="pointer-events-none absolute inset-0 size-4 text-app-muted" />}
                    </span>
                    <span className={cn(locked && 'text-app-muted')}>{option.label}</span>
                    {option.tiers && <span className="ml-auto text-right text-xs text-app-muted">
                      {locked && '需'}{option.tiers.map((item) => membershipLabels[item]).join('、')}
                    </span>}
                  </label>
                )
              })}
            </div>
          </fieldset>
        )
      })}
    </div>
  )
}
