'use client'

import { useEffect } from 'react'
import { createStore, useStore } from 'zustand'
import { requestJson } from '@/shared/api/browser'
import type {
  PlaybackStateData, Playlist, SessionView, SettingsData, Track, UiStateData, Versioned,
} from '@/shared/contracts'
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
  playerData: PlayerData | null
  refreshAccount: () => Promise<void>
  switchAccount: (id: string) => Promise<void>
  removeAccount: (id: string) => Promise<void>
  logout: () => Promise<void>
  acceptLogin: (session: SessionView) => void
}

const guestSession: SessionView = { activeAccount: null, accounts: [], revision: 0 }

export function createAccountStore() {
  return createStore<AccountState>((set, get) => {
    let refresh: Promise<void> | undefined
    let queuedRefresh: Promise<void> | undefined
    let transition: Promise<void> | undefined

    function sameAccountScope(left: SessionView, right: SessionView) {
      return left.revision === right.revision && left.activeAccount?.id === right.activeAccount?.id
    }

    async function readFavoriteTrackIds(session: SessionView) {
      if (!session.activeAccount) return []
      const result = await requestJson<{ trackIds: string[] }>('/favorites', {
        ...sessionOptions(session), cache: 'no-store',
      })
      return result.trackIds
    }

    function publishSession(session: SessionView, favoriteTrackIds: string[]) {
      set((previous) => {
        const sameScope = sameAccountScope(previous.session, session)
        const sameFavorites = sameScope && previous.favoriteTrackIds.length === favoriteTrackIds.length &&
          favoriteTrackIds.every((id, index) => previous.favoriteTrackIds[index] === id)
        return {
          session,
          isHydrated: true,
          hydrationError: null,
          favoriteTrackIds: sameFavorites ? previous.favoriteTrackIds : favoriteTrackIds,
          ...(sameScope ? {} : { playerData: null }),
        }
      })
    }

    async function hydrateAccount(session: SessionView) {
      publishSession(session, await readFavoriteTrackIds(session))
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
        // A mutation can finish while an earlier favorites read is in flight.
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
        const favoriteTrackIds = await readFavoriteTrackIds(session)
        if (refresh === task) publishSession(session, favoriteTrackIds)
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
      favoriteTrackIds: [],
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

export function useAccountState() {
  return useStore(accountStore)
}

export function useInitializeAccount() {
  useEffect(() => {
    const { isHydrated, hydrationError, refreshAccount } = accountStore.getState()
    if (!isHydrated && !hydrationError) void refreshAccount().catch(() => {})
  }, [])
}
