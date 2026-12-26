'use client'

import { useMemo, useState } from 'react'
import { saveUiStatePatch } from '@/features/auth/accountPreferenceActions'
import { getAccountContext, useAccountState } from '@/features/auth/useAccountState'
import { CollectionStatus } from '@/features/favorites/CollectionStatus'
import { SiteTrackList, TrackFilter } from '@/features/favorites/SiteTrackList'
import type { UiStateData } from '@/shared/contracts'
import { discoveryPlatforms, getMusicProviderLabel } from '@/shared/lib/musicProvider'
import { PlatformSegments } from '@/shared/ui/PlatformSelector'

type Filter = NonNullable<UiStateData['favoriteFilter']>
const providers = ['all', ...discoveryPlatforms] as const

export function LocalMusicPage() {
  const { session, playerData } = useAccountState()
  if (!session.user) return null
  if (!playerData) return <CollectionStatus title="喜欢" />
  return <LikedTracks key={session.user.id} initial={playerData.uiState.data?.favoriteFilter} />
}

function LikedTracks({ initial }: { initial?: Filter }) {
  const { favoriteTracks } = useAccountState()
  const [filter, setFilter] = useState<Filter>(initial ?? { provider: 'all', query: '' })
  const tracks = useMemo(() => filter.provider === 'all' ? favoriteTracks :
    favoriteTracks.filter((track) => track.provider === filter.provider), [favoriteTracks, filter.provider])
  function change(next: Filter) {
    setFilter(next)
    const account = getAccountContext()
    if (account) void saveUiStatePatch(account, (state) => ({ ...state, favoriteFilter: next })).catch(() => {})
  }
  return (
    <section className="mx-auto flex min-h-full w-full max-w-6xl flex-col pb-40 pt-4 sm:pt-10">
      <p className="text-xs uppercase tracking-[0.28em] text-app-muted">LunarChant Favorites</p>
      <h2 className="mt-3 text-4xl font-semibold tracking-[-0.04em]">喜欢</h2>
      <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <PlatformSegments label="喜欢平台" value={filter.provider} providers={providers}
            change={(provider) => change({ ...filter, provider })} />
          <span className="ml-2 text-sm text-app-muted">{tracks.length} 首歌曲</span>
        </div>
        <TrackFilter value={filter.query} change={(query) => change({ ...filter, query })} />
      </div>
      <SiteTrackList tracks={tracks} query={filter.query}
        emptyText={filter.provider === 'all' ? undefined : '还没有喜欢的' + getMusicProviderLabel(filter.provider) + '歌曲。'} />
    </section>
  )
}
