export type QualityProvider = 'netease' | 'kugou' | 'qq'
export type MembershipTier = 'none' | 'netease-listen' | 'netease-vip' | 'netease-svip' |
  'kugou-music' | 'kugou-vip' | 'kugou-svip' | 'qq-music' | 'qq-green' | 'qq-super' | 'other' | 'unknown'

export const membershipLabels: Record<MembershipTier, string> = {
  none: '普通用户',
  'netease-listen': '畅听会员',
  'netease-vip': '黑胶VIP',
  'netease-svip': '黑胶SVIP',
  'kugou-music': '音乐包',
  'kugou-vip': '豪华VIP',
  'kugou-svip': '超级VIP',
  'qq-music': '音乐包',
  'qq-green': '豪华绿钻',
  'qq-super': '超级会员',
  other: '会员等级未识别',
  unknown: '暂无法确认会员等级',
}

type QualityOption = {
  id: string
  label: string
  tiers?: readonly MembershipTier[]
}

const neteaseVip = ['netease-vip', 'netease-svip'] as const
const kugouVip = ['kugou-vip', 'kugou-svip'] as const
const kugouMusic = ['kugou-music', ...kugouVip] as const
// https://y.qq.com/portal/vipportal/privileges.html  无损详情还列出了音乐包。
const qqSuper = ['qq-super'] as const
const qqGreen = ['qq-green', ...qqSuper] as const

export const qualityOptions = {
  netease: [
    { id: 'standard', label: '标准' },
    { id: 'exhigh', label: '极高' },
    { id: 'lossless', label: '无损', tiers: neteaseVip },
    { id: 'hires', label: 'Hi-Res', tiers: neteaseVip },
    { id: 'jyeffect', label: '高清环绕音', tiers: neteaseVip },
    { id: 'sky', label: '沉浸环绕声', tiers: ['netease-svip'] },
    { id: 'jymaster', label: '超清母带', tiers: ['netease-svip'] },
  ],
  kugou: [
    { id: '128', label: '标准' },
    { id: '320', label: '高品', tiers: kugouMusic },
    { id: 'flac', label: '无损', tiers: kugouMusic },
    { id: 'high', label: 'Hi-Res', tiers: kugouVip },
  ],
  qq: [
    { id: 'qq-smooth', label: '流畅' },
    { id: '128', label: '标准' },
    { id: '320', label: '高品质' },
    { id: 'qq-lossless', label: '无损', tiers: ['qq-music', ...qqGreen] },
    { id: 'qq-hires', label: 'Hi-Res', tiers: qqGreen },
    { id: 'qq-premium', label: '臻品音质', tiers: qqSuper },
    { id: 'qq-master', label: '臻品母带', tiers: qqSuper },
    { id: 'qq-atmos-51', label: '臻品全景声5.1', tiers: qqSuper },
    { id: 'qq-atmos-71', label: '臻品全景声7.1', tiers: qqSuper },
    { id: 'qq-dolby', label: '杜比全景声', tiers: qqSuper },
    { id: 'qq-dts-x', label: 'DTS:X', tiers: qqSuper },
  ],
} as const satisfies Record<QualityProvider, readonly QualityOption[]>

export type PlaybackQuality = (typeof qualityOptions)[QualityProvider][number]['id']
export type QualityPreferences = Partial<Record<QualityProvider, PlaybackQuality>>
export type MusicMembership = { tier: MembershipTier; expiresAt?: number; qualities?: PlaybackQuality[]; checkPerTrack?: boolean }

export function isQualityProvider(provider: unknown): provider is QualityProvider {
  return provider === 'netease' || provider === 'kugou' || provider === 'qq'
}

export function getQualityOption(provider: QualityProvider, id: unknown): (QualityOption & { id: PlaybackQuality }) | undefined {
  return qualityOptions[provider].find((option) => option.id === id)
}

export function qualityCandidates(provider: Exclude<QualityProvider, 'qq'>, requested: PlaybackQuality): PlaybackQuality[] {
  const options = qualityOptions[provider]
  const index = options.findIndex((option) => option.id === requested)
  return options.slice(0, index + 1).reverse().map((option) => option.id)
}

export function qqQualityCandidates(requested: PlaybackQuality): PlaybackQuality[] {
  if (!getQualityOption('qq', requested)) return []
  const stereo: PlaybackQuality[] = ['qq-lossless', '320', '128', 'qq-smooth']
  const index = stereo.indexOf(requested)
  return index < 0 ? [requested, ...stereo] : stereo.slice(index)
}

export function qualityLocked(option: QualityOption, tier: MembershipTier) {
  return Boolean(option.tiers && tier !== 'unknown' && tier !== 'other' && !option.tiers.includes(tier))
}

export function allowedQuality(provider: QualityProvider, requested: PlaybackQuality, tier: MembershipTier) {
  const options: readonly (QualityOption & { id: PlaybackQuality })[] = qualityOptions[provider]
  if (!qualityLocked(getQualityOption(provider, requested) ?? options[0], tier)) return requested
  return options.findLast((option) => !qualityLocked(option, tier))?.id
}
