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
    let transition: Promise<void> | undefined

    function publishSession(session: SessionView) {
      // A10 adds the account data reads before this single Store update.
      set((previous) => {
        const sameScope = previous.session.revision === session.revision &&
          previous.session.activeAccount?.id === session.activeAccount?.id
        return {
          session,
          isHydrated: true,
          hydrationError: null,
          ...(sameScope ? {} : { playerData: null, favoriteTrackIds: [] }),
        }
      })
    }

    function recordHydrationError(error: unknown) {
      set({
        isHydrated: false,
        hydrationError: authErrorMessage(error, '登录状态加载失败，请重试。'),
      })
    }

    function refreshAccount() {
      if (transition) return transition
      if (refresh) return refresh
      set({ hydrationError: null })
      const task = readSession().then((session) => {
        if (refresh === task) publishSession(session)
      }).catch((error: unknown) => {
        if (refresh !== task) return
        if (!get().isHydrated) recordHydrationError(error)
        throw error
      }).finally(() => {
        if (refresh === task) refresh = undefined
      })
      refresh = task
      return task
    }

    function changeSession(run: (session: SessionView) => Promise<SessionView>) {
      if (transition || !get().isHydrated) {
        return Promise.reject(new Error('账号正在切换，请稍后重试。'))
      }
      const { session } = get()
      refresh = undefined
      set({ isSwitching: true })
      transition = run(session).then(publishSession).catch(async (error: unknown) => {
        // A lost response can follow a successful write. Read the current session before reopening writes.
        try {
          publishSession(await readSession())
        } catch (readError) {
          recordHydrationError(readError)
        }
        throw error
      }).finally(() => {
        transition = undefined
        set({ isSwitching: false })
      })
      return transition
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
        refresh = undefined
        publishSession(session)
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
