'use client'

import { useEffect } from 'react'
import { createStore, useStore } from 'zustand'
import { requestJson } from '@/shared/api/browser'
import type {
  AccountContext, HistorySummary, PlaybackStateData, Playlist, SessionView, SettingsData, Track, UiStateData, Versioned,
} from '@/shared/contracts'
import { readFavoriteTrackIds } from '@/features/favorites/remoteFavoriteApi'
import { readPlaylistData, type PlaylistData } from '@/features/favorites/playlistStore'
import { readHistorySummary, readRecentHistory, type HistoryItem } from '@/features/music/historyApi'
import { readAccountProfile, type AccountProfile } from '@/features/profile/profileApi'
import { readSettings, readUiState } from './accountPreferenceApi'
import { readSession, sessionOptions } from './authApi'
import { authErrorMessage } from './loginSessionUtils'

type Preferences = { settings: Versioned<SettingsData>; uiState: Versioned<UiStateData> }

type PlayerData = Preferences & {
  playback: Versioned<PlaybackStateData>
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
  profile: AccountProfile | null
  listeningHistory: { recent: HistoryItem[]; summary: HistorySummary } | null
  generation: AbortSignal
  publishPlaylistChange: (
    account: AccountContext, update: (playlists: Playlist[]) => Playlist[], favoriteTrackIds?: string[],
  ) => void
  publishProfile: (account: AccountContext, profile: AccountProfile) => void
  publishPreference: <K extends keyof Preferences>(account: AccountContext, key: K, value: Preferences[K]) => void
  publishHistory: (account: AccountContext, history: NonNullable<AccountState['listeningHistory']>) => void
  refreshAccount: () => Promise<void>
  switchAccount: (id: string) => Promise<void>
  removeAccount: (id: string) => Promise<void>
  logout: () => Promise<void>
  acceptLogin: (session: SessionView) => void
}

const guestSession: SessionView = { activeAccount: null, accounts: [], revision: 0 }
const emptyAccountData = {
  favoriteTrackIds: [] as string[], playlistData: null, playerData: null, profile: null, listeningHistory: null,
}

function matchesActiveAccount(state: AccountState, account: AccountContext) {
  return state.isHydrated && !state.isSwitching && !state.generation.aborted &&
    state.session.activeAccount?.id === account.accountId && state.session.revision === account.revision
}

async function readAccountData(session: SessionView, signal: AbortSignal) {
  if (!session.activeAccount) return emptyAccountData
  const account = { accountId: session.activeAccount.id, revision: session.revision }
  const [favoriteTrackIds, playlistData, recent, summary, playback, profile, settings, uiState] = await Promise.all([
    readFavoriteTrackIds(account, signal),
    readPlaylistData(account, signal),
    readRecentHistory(account, signal),
    readHistorySummary(account, signal),
    requestJson<Versioned<PlaybackStateData>>('/me/playback-state', { account, signal, cache: 'no-store' }),
    readAccountProfile(account, signal),
    readSettings(account, signal),
    readUiState(account, signal),
  ])
  return {
    favoriteTrackIds, playlistData, profile, listeningHistory: { recent, summary },
    playerData: { ...playlistData, playback, settings, uiState },
  }
}

function sameAccountScope(left: SessionView, right: SessionView) {
  return left.revision === right.revision && left.activeAccount?.id === right.activeAccount?.id
}

function newest<T>(local: Versioned<T>, remote: Versioned<T>) {
  return local.version >= remote.version ? local : remote
}

export function createAccountStore() {
  return createStore<AccountState>((set, get) => {
    let refresh: Promise<void> | undefined
    let refreshController: AbortController | undefined
    let queuedRefresh: Promise<void> | undefined
    let transition: Promise<void> | undefined
    let generation = new AbortController()
    let playlistChange = 0
    let profileChange = 0
    let historyChange = 0

    function invalidateGeneration() {
      generation.abort()
      generation = new AbortController()
    }

    async function hydrateAccount(session: SessionView, signal: AbortSignal) {
      const readPlaylistVersion = playlistChange
      const readProfileVersion = profileChange
      const readHistoryVersion = historyChange
      const data = await readAccountData(session, signal)
      if (signal.aborted) return
      set((previous) => {
        const sameScope = sameAccountScope(previous.session, session)
        const keepReadback = sameScope && readPlaylistVersion !== playlistChange
        const ids = keepReadback ? previous.favoriteTrackIds : data.favoriteTrackIds
        const sameFavorites = sameScope && previous.favoriteTrackIds.length === ids.length &&
          ids.every((id, index) => previous.favoriteTrackIds[index] === id)
        const playlistData = keepReadback ? previous.playlistData : data.playlistData
        let playerData = data.playerData
        if (playerData && previous.playerData && sameScope) {
          playerData = {
            ...playerData,
            ...playlistData,
            playback: previous.generation === generation.signal ? previous.playerData.playback : playerData.playback,
            settings: newest(previous.playerData.settings, playerData.settings),
            uiState: newest(previous.playerData.uiState, playerData.uiState),
          }
        }
        return {
          ...data, session, playlistData, playerData, isHydrated: true, hydrationError: null,
          generation: generation.signal,
          favoriteTrackIds: sameFavorites ? previous.favoriteTrackIds : ids,
          profile: sameScope && readProfileVersion !== profileChange ? previous.profile : data.profile,
          listeningHistory: sameScope && readHistoryVersion !== historyChange ? previous.listeningHistory : data.listeningHistory,
        }
      })
    }

    function recordHydrationError(error: unknown) {
      invalidateGeneration()
      set({
        ...emptyAccountData,
        session: guestSession,
        generation: generation.signal,
        isHydrated: false,
        hydrationError: authErrorMessage(error, '登录状态加载失败，请重试。'),
      })
    }

    function refreshAccount() {
      if (transition) return transition
      if (refresh) {
        if (!get().isHydrated) return refresh
        // 写入可能在上一批读取期间完成，再读一批以取得该次写入的结果。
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
      const controller = new AbortController()
      refreshController = controller
      set({ hydrationError: null })
      const task = readSession(controller.signal).then(async (session) => {
        if (controller.signal.aborted) return
        if (get().isHydrated && !sameAccountScope(get().session, session)) {
          invalidateGeneration()
          set({ ...emptyAccountData, isHydrated: false, isSwitching: true, session: guestSession })
        }
        await hydrateAccount(session, controller.signal)
      }).catch((error: unknown) => {
        if (controller.signal.aborted) return
        recordHydrationError(error)
        controller.abort()
        throw error
      }).finally(() => {
        if (refresh === task) {
          refresh = undefined
          refreshController = undefined
          if (get().isSwitching) set({ isSwitching: false })
        }
      })
      refresh = task
      return task
    }

    function startTransition() {
      refreshController?.abort()
      refreshController = undefined
      refresh = undefined
      queuedRefresh = undefined
      invalidateGeneration()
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
      return trackTransition(run(session).then(async (current) => {
        await hydrateAccount(current, generation.signal).catch((error: unknown) => {
          recordHydrationError(error)
          throw error
        })
      }, async (error: unknown) => {
        // 响应丢失时，先重新读取权威会话，再开放写入。
        try {
          await hydrateAccount(await readSession(), generation.signal)
        } catch (readError) {
          recordHydrationError(readError)
        }
        throw error
      }))
    }

    return {
      ...emptyAccountData,
      session: guestSession,
      generation: generation.signal,
      isHydrated: false,
      isSwitching: false,
      hydrationError: null,
      publishPlaylistChange(account, update, favoriteTrackIds) {
        const state = get()
        if (!matchesActiveAccount(state, account) || !state.playlistData || !state.playerData) return
        playlistChange++
        const playlists = update(state.playlistData.playlists)
        set({
          playlistData: { ...state.playlistData, playlists },
          playerData: { ...state.playerData, playlists },
          favoriteTrackIds: favoriteTrackIds ?? state.favoriteTrackIds,
        })
      },
      publishProfile(account, profile) {
        if (!matchesActiveAccount(get(), account) || profile.accountId !== account.accountId) return
        profileChange++
        set({ profile })
      },
      publishPreference(account, key, value) {
        const state = get()
        if (!matchesActiveAccount(state, account) || !state.playerData) return
        if (state.playerData[key].version > value.version) return
        set({ playerData: { ...state.playerData, [key]: value } })
      },
      publishHistory(account, listeningHistory) {
        if (!matchesActiveAccount(get(), account)) return
        historyChange++
        set({ listeningHistory })
      },
      refreshAccount,
      switchAccount(id) {
        if (get().session.activeAccount?.id === id && !get().isSwitching) return Promise.resolve()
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
        void trackTransition(hydrateAccount(session, generation.signal).catch(recordHydrationError))
      },
    }
  })
}

export const accountStore = createAccountStore()

export function getAccountContext(): AccountContext | null {
  const { session, isHydrated, isSwitching, generation } = accountStore.getState()
  return isHydrated && !isSwitching && session.activeAccount && !generation.aborted
    ? { accountId: session.activeAccount.id, revision: session.revision }
    : null
}

export function isCurrentAccount(account: AccountContext) {
  return matchesActiveAccount(accountStore.getState(), account)
}

export function accountGeneration(account: AccountContext) {
  const state = accountStore.getState()
  if (!matchesActiveAccount(state, account)) throw new DOMException('当前账号已切换', 'AbortError')
  return state.generation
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
