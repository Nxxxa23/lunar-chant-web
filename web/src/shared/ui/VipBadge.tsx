import { membershipLabels } from '@/shared/lib/playbackQuality'
import type { TrackMembership } from '@/shared/types/track'

export function VipBadge({ tier }: { tier?: TrackMembership } = {}) {
  const label = tier ? membershipLabels[tier] : 'VIP'
  return (
    <span
      className="inline-flex shrink-0 items-center rounded-app-pill border border-app-border-strong bg-app-panel-strong px-1.5 text-[0.6875rem] leading-4 font-semibold text-app-text"
      title={'完整播放需' + label}
    >
      {label}
    </span>
  )
}
