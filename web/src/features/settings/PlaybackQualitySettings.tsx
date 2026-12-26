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
  { key: 'qq', label: 'QQ音乐' },
] as const

export function PlaybackQualitySettings() {
  const { session } = useAccountState()
  const memberships = useMusicMemberships()
  const preferences = useSettingsStore((state) => state.playbackQuality)
  const setQuality = useSettingsStore((state) => state.setPlaybackQuality)

  return (
    <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
      {providers.map(({ key, label }) => {
        const binding = session.accounts.find((account) => account.provider === key)
        const authorized = binding?.authorizationStatus === 'AUTHORIZED'
        const canChoose = authorized || key === 'qq'
        const membership = memberships[key]
        const tier = membership?.tier ?? 'unknown'
        const selected = preferences?.[key]
        const value = selected && (key !== 'qq' || membership?.checkPerTrack !== undefined)
          ? allowedQuality(key, selected, tier) : selected
        const options: readonly {
          id: PlaybackQuality | undefined
          label: string
          tiers?: readonly MembershipTier[]
        }[] =
          [{ id: undefined, label: '自动' }, ...qualityOptions[key].filter((option) =>
            key !== 'qq' || session.qqAuthorizationAvailable || !('tiers' in option))]
        return (
          <fieldset key={key} className={cn('min-w-0', key === 'qq' && 'sm:max-lg:col-span-2')} disabled={!canChoose}>
            <legend className="text-sm font-semibold">{label}</legend>
            <p className="mb-2 mt-1 text-xs text-app-muted">
              {authorized ? membership ? membershipLabels[tier] : '正在查询会员等级'
                : binding ? '需要重新授权' : key === 'qq' ? '可先保存普通档位偏好，播放需要有效授权' : '未绑定音乐账号'}
            </p>
            {membership?.error && <p role="alert" className="mb-2 break-words text-xs text-app-muted">{membership.error}</p>}
            <div className={cn('grid content-start gap-1', key === 'qq' && 'sm:max-lg:grid-cols-2')}>
              {options.map((option) => {
                const tierLocked = option.id !== undefined && qualityLocked({ ...option, id: option.id }, tier)
                const qqPaid = key === 'qq' && !!option.tiers
                const granted = option.id !== undefined && membership?.qualities?.includes(option.id)
                const locked = qqPaid ? !authorized || !(granted ?? (membership?.checkPerTrack && !tierLocked)) : tierLocked
                const showRequirement = locked && (!qqPaid || !authorized || tierLocked)
                const checked = value === option.id
                return (
                  <label key={option.id ?? 'auto'} className={cn(
                    'flex min-h-10 items-center gap-3 rounded-app-lg border px-3 py-2 text-sm focus-within:border-app-accent',
                    checked && canChoose && !locked ? 'border-app-accent bg-app-accent-soft' : 'border-transparent',
                    locked || !canChoose ? 'text-app-muted' : 'cursor-pointer hover:bg-app-panel',
                  )}>
                    <span className="relative size-4 shrink-0">
                      <input type="radio" className={cn('absolute inset-0 size-4 appearance-none rounded-full border border-app-muted checked:border-app-accent checked:bg-app-accent checked:shadow-[inset_0_0_0_3px_var(--color-panel-strong)] disabled:opacity-50', locked && 'opacity-0 disabled:opacity-0')} name={'playback-quality-' + key}
                        checked={canChoose && checked} disabled={locked} onChange={() => setQuality(key, option.id)} />
                      {locked && <LockKeyhole aria-hidden="true" className="pointer-events-none absolute inset-0 size-4 text-app-muted" />}
                    </span>
                    <span className={cn('shrink-0', locked && 'text-app-muted')}>{option.label}</span>
                    {option.tiers && <span className="ml-auto text-right text-xs text-app-muted">
                      {showRequirement && '需'}{option.tiers.map((item) => membershipLabels[item]).join('、')}
                      {qqPaid && locked && authorized && !tierLocked && membership?.qualities && (
                        <span className="block">{checked ? '已保存，当前不可用' : '当前授权未提供'}</span>
                      )}
                    </span>}
                  </label>
                )
              })}
            </div>
            {key === 'qq' && membership?.checkPerTrack && (
              <p className="mt-3 text-xs leading-5 text-app-muted">播放时按歌曲核对可用音质。所选音质不可用或浏览器无法解码时，自动降低音质。</p>
            )}
            {key === 'qq' && !session.qqAuthorizationAvailable && <p className="mt-2 text-xs text-app-muted">无损、Hi-Res和臻品系列尚未开放选择。</p>}
          </fieldset>
        )
      })}
    </div>
  )
}
