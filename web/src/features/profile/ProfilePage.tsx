'use client'

import { useEffect, useMemo, useState, type ChangeEvent } from 'react'
import { useRouter } from 'next/navigation'
import { isCurrentAccount, useAccountState } from '@/features/auth/useAccountState'
import { useLibraryPlayback } from '@/features/music/useLibraryPlayback'
import { useListeningHistory } from '@/features/music/useListeningHistory'
import type { AccountContext, AccountSummary, Track } from '@/shared/contracts'
import { getErrorMessage } from '@/shared/lib/error'
import { toViewTrack } from '@/shared/lib/trackContract'
import { matchTrackKeyword } from '@/shared/lib/trackUtils'
import { Button } from '@/shared/ui/button'
import { ListeningHeatmap, ProfileIdentityCard, ProfileMetric, ProfileTrackList } from './ProfileComponents'
import { formatListeningDuration, formatPlayedAt } from './profileStats'
import { loadAccountProfile, saveProfileAvatar, saveProfileNickname, useProfileStore } from './profileStore'

const MAX_VISIBLE_PROFILE_TRACKS = 18
const emptyLibrary: Track[] = []

export function ProfilePage() {
  const { session, isHydrated, isSwitching, playlistData } = useAccountState()
  const active = isHydrated && !isSwitching ? session.activeAccount : null
  const account = active ? { accountId: active.id, revision: session.revision } : null
  return (
    <AccountProfile
      key={account ? `${account.accountId}:${account.revision}` : 'guest'}
      active={active}
      account={account}
      library={account ? playlistData?.library ?? emptyLibrary : emptyLibrary}
    />
  )
}

function AccountProfile({ active, account, library }: {
  active: AccountSummary | null
  account: AccountContext | null
  library: Track[]
}) {
  const router = useRouter()
  const history = useListeningHistory(account, true)
  const summary = history.data?.summary
  const [rankQuery, setRankQuery] = useState('')
  const [historyQuery, setHistoryQuery] = useState('')
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const playback = useLibraryPlayback(account, library, setErrorMessage)
  const rankedRows = useMemo(() => summary?.topTracks.map(({ track, playCount }) => ({
    viewTrack: toViewTrack(track), track, meta: `${playCount} 次`,
  })) ?? [], [summary])
  const recentRows = useMemo(() => history.data?.recent.map(({ track, playedAt }) => ({
    viewTrack: toViewTrack(track), track, meta: formatPlayedAt(playedAt),
  })) ?? [], [history.data])
  const days = useMemo(() => summary?.days.map(({ date, count }) => ({ dateKey: date, count })) ?? [], [summary])

  return (
    <section className="mx-auto flex w-full max-w-7xl flex-col gap-6 pb-40 pt-10">
      <div className="grid min-w-0 gap-6 lg:grid-cols-[260px_minmax(0,1fr)]">
        <ProfileIdentity
          active={active}
          account={account}
          onSwitchAccount={() => router.push('/login')}
          setErrorMessage={setErrorMessage}
        />
        <div className="min-w-0">
          <ListeningHeatmap days={days} />
          <div className="mt-3 flex justify-end gap-10 pr-5">
            <ProfileMetric label="累计时长" value={formatListeningDuration((summary?.listenedMs ?? 0) / 1000)} />
            <ProfileMetric label="有效播放" value={`${summary?.playCount ?? 0} 次`} />
          </div>
        </div>
      </div>

      {errorMessage || history.error ? (
        <p role="alert" className="rounded-app-xl border border-app-danger-border bg-app-danger-soft px-4 py-3 text-sm text-app-text">
          {errorMessage || history.error}
          {history.error ? (
            <Button type="button" variant="ghost" size="sm" className="ml-2" onClick={history.retry}>
              重试
            </Button>
          ) : null}
        </p>
      ) : null}

      {history.isLoading ? (
        <p role="status" className="text-center text-sm text-app-muted">正在加载播放记录…</p>
      ) : history.error && !history.data ? null : (
        <div className="grid min-w-0 gap-6 xl:grid-cols-2">
          <ProfileTrackList
            currentTrackId={playback.currentTrackId}
            emptyText="还没有形成播放排行，先去听几首歌吧。"
            query={rankQuery}
            resolvingTrackId={playback.resolvingTrackId}
            title="听歌次数排行"
            tracks={rankedRows.filter(({ viewTrack }) => matchTrackKeyword(viewTrack, rankQuery)).slice(0, MAX_VISIBLE_PROFILE_TRACKS)}
            onPlay={(track) => void playback.play(track)}
            onQueryChange={setRankQuery}
          />
          <ProfileTrackList
            currentTrackId={playback.currentTrackId}
            emptyText="最近播放列表还是空的，开始播放后这里就会出现记录。"
            query={historyQuery}
            resolvingTrackId={playback.resolvingTrackId}
            title="最近听歌记录"
            tracks={recentRows.filter(({ viewTrack }) => matchTrackKeyword(viewTrack, historyQuery)).slice(0, MAX_VISIBLE_PROFILE_TRACKS)}
            onPlay={(track) => void playback.play(track)}
            onQueryChange={setHistoryQuery}
          />
        </div>
      )}
    </section>
  )
}

function ProfileIdentity({ active, account, onSwitchAccount, setErrorMessage }: {
  active: AccountSummary | null
  account: AccountContext | null
  onSwitchAccount: () => void
  setErrorMessage: (message: string | null) => void
}) {
  const nickname = useProfileStore((profile) => profile.nickname)
  const avatar = useProfileStore((profile) => profile.avatarDataUrl)
  const [nicknameDraft, setNicknameDraft] = useState<string | null>(null)
  const [profileLoaded, setProfileLoaded] = useState(false)
  const [isUploadingAvatar, setIsUploadingAvatar] = useState(false)
  const isKugou = active?.provider === 'kugou'
  const accountId = account?.accountId
  const revision = account?.revision

  useEffect(() => {
    if (accountId === undefined || revision === undefined) return
    const scope = { accountId, revision }
    const controller = new AbortController()
    const signal = controller.signal
    void loadAccountProfile(scope, signal)
      .catch((error: unknown) => {
        if (!signal.aborted && isCurrentAccount(scope)) {
          setErrorMessage(getErrorMessage(error, '个人资料加载失败，请稍后重试。'))
        }
      })
      .finally(() => {
        if (!signal.aborted && isCurrentAccount(scope)) setProfileLoaded(true)
      })
    return () => controller.abort()
  }, [accountId, revision, setErrorMessage])

  async function handleNicknameSave() {
    if (!account || nicknameDraft === null || !isCurrentAccount(account)) return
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

  async function handleAvatarChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!account || !file || !isKugou || isUploadingAvatar || !isCurrentAccount(account)) return
    setIsUploadingAvatar(true)
    setErrorMessage(null)
    try {
      await saveProfileAvatar(account, file)
    } catch (error) {
      if (isCurrentAccount(account)) setErrorMessage(getErrorMessage(error, '头像更新失败，请稍后重试。'))
    } finally {
      setIsUploadingAvatar(false)
    }
  }

  return (
    <ProfileIdentityCard
      canCustomizeAvatar={isKugou}
      displayAvatarUrl={(isKugou && avatar) || active?.avatarUrl || null}
      hasVip={active?.vip ?? false}
      nickname={nicknameDraft ?? nickname}
      editingDisabled={!profileLoaded}
      isUploadingAvatar={isUploadingAvatar}
      onAvatarChange={(event) => void handleAvatarChange(event)}
      onSwitchAccount={onSwitchAccount}
      onNicknameChange={setNicknameDraft}
      onNicknameSave={() => void handleNicknameSave()}
    />
  )
}
