'use client'

import { useEffect } from 'react'
import { createStore, useStore } from 'zustand'
import { requestJson } from '@/shared/api/browser'
import type {
  AccountContext, PlaybackStateData, Playlist, SessionView, SettingsData, Track, UiStateData, Versioned,
} from '@/shared/contracts'
import { readFavoriteTrackIds } from '@/features/favorites/remoteFavoriteApi'
import { readPlaylistData, type PlaylistData } from '@/features/favorites/playlistStore'
import { readSession, sessionOptions } from './authApi'
import { authErrorMessage } from './loginSessionUtils'

type PlayerData = {
  playback: Versioned<PlaybackStateData>
  settings: Versioned<SettingsData>
  uiState: Versioned<UiStateData>
  library: Track[]
  playlists: Playlist[]
}

type AccountState = {
  session: SessionView
  isHydrated: boolean
  isSwitching: boolean
  hydrationError: string | null
  favoriteTrackIds: string[]
  playlistData: PlaylistData | null
  playerData: PlayerData | null
  publishPlaylistChange: (
    account: AccountContext, update: (playlists: Playlist[]) => Playlist[], favoriteTrackIds?: string[],
  ) => void
  refreshAccount: () => Promise<void>
  switchAccount: (id: string) => Promise<void>
  removeAccount: (id: string) => Promise<void>
  logout: () => Promise<void>
  acceptLogin: (session: SessionView) => void
}

const guestSession: SessionView = { activeAccount: null, accounts: [], revision: 0 }

function matchesActiveAccount(state: AccountState, account: AccountContext) {
  return state.isHydrated && !state.isSwitching &&
    state.session.activeAccount?.id === account.accountId && state.session.revision === account.revision
}

export function createAccountStore() {
  return createStore<AccountState>((set, get) => {
    let refresh: Promise<void> | undefined
    let queuedRefresh: Promise<void> | undefined
    let transition: Promise<void> | undefined
    let playlistChange = 0

    function sameAccountScope(left: SessionView, right: SessionView) {
      return left.revision === right.revision && left.activeAccount?.id === right.activeAccount?.id
    }

    async function readAccountData(session: SessionView) {
      if (!session.activeAccount) return { favoriteTrackIds: [], playlistData: null }
      const account = { accountId: session.activeAccount.id, revision: session.revision }
      const [favoriteTrackIds, playlistData] = await Promise.all([
        readFavoriteTrackIds(account),
        readPlaylistData(account),
      ])
      return { favoriteTrackIds, playlistData }
    }

    function publishSession(
      session: SessionView,
      data: Awaited<ReturnType<typeof readAccountData>>,
      readVersion = playlistChange,
    ) {
      set((previous) => {
        const sameScope = sameAccountScope(previous.session, session)
        // 若读请求期间收到了写入结果，保留已确认的快照，下一次刷新再读。
        const keepReadback = sameScope && readVersion !== playlistChange
        const favoriteTrackIds = keepReadback ? previous.favoriteTrackIds : data.favoriteTrackIds
        const sameFavorites = sameScope && previous.favoriteTrackIds.length === favoriteTrackIds.length &&
          favoriteTrackIds.every((id, index) => previous.favoriteTrackIds[index] === id)
        return {
          session,
          isHydrated: true,
          hydrationError: null,
          favoriteTrackIds: sameFavorites ? previous.favoriteTrackIds : favoriteTrackIds,
          playlistData: keepReadback ? previous.playlistData : data.playlistData,
          ...(sameScope ? {} : { playerData: null }),
        }
      })
    }

    async function hydrateAccount(session: SessionView) {
      publishSession(session, await readAccountData(session))
    }

    function recordHydrationError(error: unknown) {
      set({
        isHydrated: false,
        hydrationError: authErrorMessage(error, '登录状态加载失败，请重试。'),
      })
    }

    function refreshAccount() {
      if (transition) return transition
      if (refresh) {
        if (!get().isHydrated) return refresh
        // A mutation can finish while an earlier account data read is in flight.
        if (!queuedRefresh) {
          const next = () => {
            if (queuedRefresh !== queued) return
            queuedRefresh = undefined
            return refreshAccount()
          }
          const queued: Promise<void> = refresh.then(next, next)
          queuedRefresh = queued
        }
        return queuedRefresh
      }
      set({ hydrationError: null })
      const task = readSession().then(async (session) => {
        if (refresh !== task) return
        if (get().isHydrated && !sameAccountScope(get().session, session)) {
          set({ isHydrated: false, isSwitching: true })
        }
        const readVersion = playlistChange
        const data = await readAccountData(session)
        if (refresh === task) publishSession(session, data, readVersion)
      }).catch((error: unknown) => {
        if (refresh !== task) return
        if (!get().isHydrated) recordHydrationError(error)
        throw error
      }).finally(() => {
        if (refresh === task) {
          refresh = undefined
          if (get().isSwitching) set({ isSwitching: false })
        }
      })
      refresh = task
      return task
    }

    function startTransition() {
      refresh = undefined
      queuedRefresh = undefined
      set({ isSwitching: true })
    }

    function trackTransition(task: Promise<void>) {
      transition = task.finally(() => {
        transition = undefined
        set({ isSwitching: false })
      })
      return transition
    }

    function changeSession(run: (session: SessionView) => Promise<SessionView>) {
      if (transition || !get().isHydrated) {
        return Promise.reject(new Error('账号正在切换，请稍后重试。'))
      }
      const { session } = get()
      startTransition()
      let changed = false
      return trackTransition(run(session).then((current) => {
        changed = true
        return hydrateAccount(current)
      }).catch(async (error: unknown) => {
        // A lost response can follow a successful write. Read the current session before reopening writes.
        try {
          await hydrateAccount(await readSession())
          if (changed) return
        } catch (readError) {
          recordHydrationError(readError)
        }
        throw error
      }))
    }

    return {
      session: guestSession,
      isHydrated: false,
      isSwitching: false,
      hydrationError: null,
      playerData: null,
      playlistData: null,
      favoriteTrackIds: [],
      publishPlaylistChange(account, update, favoriteTrackIds) {
        const state = get()
        if (!matchesActiveAccount(state, account) || !state.playlistData) return
        playlistChange++
        set({
          playlistData: { ...state.playlistData, playlists: update(state.playlistData.playlists) },
          favoriteTrackIds: favoriteTrackIds ?? state.favoriteTrackIds,
        })
      },
      refreshAccount,
      switchAccount(id) {
        if (get().session.activeAccount?.id === id) return Promise.resolve()
        return changeSession((current) => requestJson<SessionView>('/session/active-account', {
          ...sessionOptions(current), method: 'PUT', json: { accountId: id },
        }))
      },
      removeAccount(id) {
        return changeSession((current) => requestJson<SessionView>(`/session/accounts/${encodeURIComponent(id)}`, {
          ...sessionOptions(current), method: 'DELETE',
        }))
      },
      logout() {
        return changeSession(async (current) => {
          await requestJson<void>('/session', { ...sessionOptions(current), method: 'DELETE' })
          return guestSession
        })
      },
      acceptLogin(session) {
        if (transition) return
        startTransition()
        void trackTransition(hydrateAccount(session).catch(recordHydrationError))
      },
    }
  })
}

const accountStore = createAccountStore()

export function isCurrentAccount(account: AccountContext) {
  return matchesActiveAccount(accountStore.getState(), account)
}

export function useAccountState() {
  return useStore(accountStore)
}

export function useInitializeAccount() {
  useEffect(() => {
    const { isHydrated, hydrationError, refreshAccount } = accountStore.getState()
    if (!isHydrated && !hydrationError) void refreshAccount().catch(() => {})
  }, [])
}
