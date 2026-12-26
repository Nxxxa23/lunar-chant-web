'use client'

import { useMemo, useState } from 'react'
import { MusicAccountsSection } from '@/features/auth/MusicAccountsSection'
import { isCurrentAccount, useAccountState } from '@/features/auth/useAccountState'
import { saveUiStatePatch } from '@/features/auth/accountPreferenceActions'
import { usePlayerActions } from '@/features/player/usePlayerActions'
import { usePlayerStore } from '@/features/player/playerStore'
import { PlatformSelector } from '@/shared/ui/PlatformSelector'
import { Button } from '@/shared/ui/button'
import { useListeningHistory } from '@/features/music/useListeningHistory'
import type { AccountContext, DiscoveryProvider, HistorySummary, Track } from '@/shared/contracts'
import { getErrorMessage } from '@/shared/lib/error'
import { discoveryPlatforms } from '@/shared/lib/musicProvider'
import { toViewTrack } from '@/shared/lib/trackContract'
import { matchTrackKeyword } from '@/shared/lib/trackUtils'
import { ListeningHeatmap, ProfileIdentityCard, ProfileMetric, ProfileTrackList } from './ProfileComponents'
import { formatListeningDuration, formatPlayedAt } from './profileStats'
import { AvatarEditor } from './AvatarEditor'
import { saveProfileAvatar, saveProfileNickname, useProfileStore } from './profileStore'

export function ProfilePage() {
  const { session, playerData, accountDataError } = useAccountState()
  if (!session.user || (!playerData && !accountDataError)) return null
  return <SiteProfile key={session.user.id} account={{ accountId: session.user.id, revision: session.revision }}
    initial={playerData?.uiState.data?.rankingProvider ?? 'netease'} />
}

function SiteProfile({ account, initial }: { account: AccountContext; initial: DiscoveryProvider }) {
  const [provider, setProvider] = useState(initial)
  const history = useListeningHistory(account, provider)
  function change(next: DiscoveryProvider) {
    setProvider(next)
    void saveUiStatePatch(account, (current) => ({ ...current, rankingProvider: next })).catch(() => {})
  }
  return (
    <section className="mx-auto flex w-full max-w-7xl flex-col gap-6 pb-40 pt-4 sm:pt-10">
      <h2 className="text-4xl font-semibold tracking-[-0.04em]">个人主页</h2>
      <ProfileOverview account={account} summary={history.data?.summary} />
      <MusicAccountsSection />
      {history.error && (
        <p role="alert" className="rounded-app-xl border border-app-danger-border bg-app-danger-soft px-4 py-3 text-sm text-app-text">
          {history.error}
          <Button size="sm" variant="ghost" className="ml-2" onClick={history.retry}>重试</Button>
        </p>
      )}
      <ProfileListening provider={provider} change={change} history={history} />
    </section>
  )
}

function ProfileOverview({ account, summary }: {
  account: AccountContext
  summary: HistorySummary | null | undefined
}) {
  const days = useMemo(() => summary?.days.map(({ date, count }) => ({ dateKey: date, count })) ?? [], [summary])
  return (
    <div className="grid min-w-0 gap-6 lg:grid-cols-[260px_minmax(0,1fr)]">
      <ProfileIdentity account={account} />
      <div className="min-w-0">
        <ListeningHeatmap days={days} />
        <div className="mt-3 flex flex-wrap justify-end gap-5 pr-3 sm:gap-10 sm:pr-5">
          <ProfileMetric label="累计时长" value={summary ? formatListeningDuration(summary.listenedMs / 1000) : '—'} />
          <ProfileMetric label="有效播放" value={summary ? String(summary.playCount) + ' 次' : '—'} />
        </div>
      </div>
    </div>
  )
}

function ProfileListening({ provider, change, history }: {
  provider: DiscoveryProvider
  change: (next: DiscoveryProvider) => void
  history: ReturnType<typeof useListeningHistory>
}) {
  const { playTrackFromQueue } = usePlayerActions()
  const currentTrackId = usePlayerStore((state) => state.currentTrack?.id)
  const queueIndex = usePlayerStore((state) => state.queueIndex)
  const [resolving, setResolving] = useState<string | null>(null)
  const [rankQuery, setRankQuery] = useState('')
  const [historyQuery, setHistoryQuery] = useState('')
  const rankedRows = useMemo(() => history.data?.summary?.topTracks.map(({ track, playCount }, index) => ({
    key: track.id, index, viewTrack: toViewTrack(track), track, meta: String(playCount) + ' 次',
  })) ?? [], [history.data?.summary])
  const recentRows = useMemo(() => history.data?.recent.map(({ eventId, track, playedAt, sourceName }, index) => ({
    key: eventId, index, viewTrack: toViewTrack(track), track, meta: formatPlayedAt(playedAt), sourceName,
  })) ?? [], [history.data?.recent])
  function play(rows: { key: string; track: Track }[], index: number) {
    const { track, key } = rows[index]
    void playTrackFromQueue({
      track, index, queue: rows.map((row) => row.track),
      onResolvingChange: (id) => setResolving(id ? key : null),
    }).catch(() => {})
  }
  return (
    <div className="grid min-w-0 gap-6 xl:grid-cols-2">
      <ProfileTrackList
        title="听歌次数排行"
        controls={<PlatformSelector value={provider} label="排行平台" change={change} providers={discoveryPlatforms} />}
        currentTrackId={currentTrackId}
        emptyText="还没有形成播放排行，先去听几首歌吧。"
        query={rankQuery}
        loading={history.loading}
        failed={!!history.error}
        resolving={resolving}
        tracks={rankedRows.filter(({ viewTrack }) => matchTrackKeyword(viewTrack, rankQuery))}
        onPlay={(index) => play(rankedRows, index)}
        onQueryChange={setRankQuery}
      />
      <ProfileTrackList
        title="最近听歌记录"
        currentTrackId={currentTrackId}
        queueIndex={queueIndex}
        emptyText="还没有播放记录。"
        query={historyQuery}
        loading={history.loading && !history.data}
        failed={!!history.error}
        resolving={resolving}
        tracks={recentRows.filter(({ viewTrack, sourceName }) => matchTrackKeyword(viewTrack, historyQuery) ||
          sourceName?.toLowerCase().includes(historyQuery.trim().toLowerCase()))}
        onPlay={(index) => play(recentRows, index)}
        onQueryChange={setHistoryQuery}
        hasMore={history.hasMore}
        loadingMore={history.loadingMore}
        loadMore={history.loadMore}
      />
    </div>
  )
}

function ProfileIdentity({ account }: { account: AccountContext }) {
  const nickname = useProfileStore((profile) => profile.nickname)
  const avatar = useProfileStore((profile) => profile.avatarDataUrl)
  const [nicknameDraft, setNicknameDraft] = useState<string | null>(null)
  const { profile } = useAccountState()
  const [original, setOriginal] = useState<File | string | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  async function handleNicknameSave() {
    if (nicknameDraft === null || !isCurrentAccount(account)) return
    const trimmed = nicknameDraft.trim()
    if (trimmed === nickname) {
      setNicknameDraft(null)
      return
    }
    setErrorMessage(null)
    try {
      await saveProfileNickname(account, trimmed)
      setNicknameDraft((current) => current === nicknameDraft ? null : current)
    } catch (error) {
      if (isCurrentAccount(account)) setErrorMessage(getErrorMessage(error, '昵称保存失败，请稍后重试。'))
    }
  }

  return (
    <>
      <ProfileIdentityCard
        displayAvatarUrl={avatar}
        nickname={nicknameDraft ?? nickname}
        errorMessage={errorMessage}
        onRecrop={profile?.avatarOriginalAssetId ? () => setOriginal(profile.avatarOriginalAssetId) : undefined}
        onAvatarChange={setOriginal}
        onNicknameChange={setNicknameDraft}
        onNicknameSave={() => void handleNicknameSave()}
      />
      {original && <AvatarEditor original={original} initial={typeof original === 'string' ? profile?.avatarCrop : null}
        onSave={(file, source, crop) => saveProfileAvatar(account, file, source, crop)} onClose={() => setOriginal(null)} />}
    </>
  )
}
