import { getMusicProviderLabel } from '@/shared/lib/musicProvider'
import { membershipLabels } from '@/shared/lib/playbackQuality'
import { membershipFromPlaybackMessage } from '@/shared/lib/trackContract'
import type { DiscoveryProvider } from '@/shared/contracts'
import type { PlaybackRequirement } from '@/shared/types'
import type { TrackMembership } from '@/shared/types/track'
import { PlatformError } from './request'

export function playbackRestricted(provider: DiscoveryProvider, reason: PlaybackRequirement | 'region' | 'copyright', membership?: TrackMembership) {
  const name = getMusicProviderLabel(provider)
  switch (reason) {
    case 'vip':
      return new PlatformError(403, 'TRACK_VIP_REQUIRED', membership
        ? '这首歌完整播放需要' + membershipLabels[membership] + '，当前账号没有相应的播放权限。'
        : '这首歌需要' + name + 'VIP，当前账号没有这首歌的会员播放权限。')
    case 'purchase':
      return new PlatformError(403, 'TRACK_PURCHASE_REQUIRED', '这首歌需要在' + name + '购买后才能播放。')
    case 'region':
      return new PlatformError(403, 'TRACK_REGION_RESTRICTED', name + '暂未在当前地区提供这首歌。')
    case 'copyright':
      return new PlatformError(403, 'TRACK_COPYRIGHT_RESTRICTED', name + '因版权限制无法播放这首歌。')
  }
}

export function explicitPlaybackRestriction(provider: DiscoveryProvider, message: unknown) {
  if (typeof message !== 'string') return
  if (/(?:当前|所在)(?:的)?(?:地区|区域).{0,20}(?:无法|不可|暂不|不支持)/.test(message)) return playbackRestricted(provider, 'region')
  if (/(?:版权限制|版权原因|暂无版权|未获版权)/.test(message)) return playbackRestricted(provider, 'copyright')
  if (/(?:需(?:要)?|请先)购买|购买(?:单曲|专辑)?后(?:才|方)可/.test(message)) return playbackRestricted(provider, 'purchase')
  const membership = membershipFromPlaybackMessage(provider, message)
  if (!message.includes('音质') && (membership || /(?:仅限|需(?:要)?(?:开通)?|请先开通)(?:音乐|付费)?(?:VIP|会员)|(?:VIP|会员)(?:专享|专属|权限不足)/i.test(message))) {
    return playbackRestricted(provider, 'vip', membership)
  }
}

export function sourceUnavailable(provider: DiscoveryProvider, requirement: PlaybackRequirement | null | undefined, hasVip?: boolean, membership?: TrackMembership) {
  if (requirement === 'purchase' || (requirement === 'vip' && hasVip === false)) {
    return playbackRestricted(provider, requirement, membership)
  }
  return new PlatformError(404, 'SOURCE_NOT_FOUND', getMusicProviderLabel(provider) + '暂未提供这首歌的可播放音源。')
}
