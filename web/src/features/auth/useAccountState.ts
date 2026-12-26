'use client'

import { useEffect } from 'react'
import { createStore, useStore } from 'zustand'
import { ApiError, requestJson } from '@/shared/api/browser'
import type {
  AccountContext, PlaybackStateData, Playlist, SessionView, SiteFavorites, SettingsData, Track, UiStateData, Versioned,
} from '@/shared/contracts'
import { flushListeningHistory } from '@/features/player/listeningHistory'
import { getPlaybackScope } from '@/features/player/playbackPersistence'
import { usePlayerStore } from '@/features/player/playerStore'
import { playlistDataFor, type PlaylistData } from '@/features/favorites/playlistStore'
import { readAccountProfile, type AccountProfile } from '@/features/profile/profileApi'
import { readDevicePlayback, readDeviceUi } from '@/shared/lib/deviceState'
import { readSettings } from './accountPreferenceApi'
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
  accountDataError: string | null
  playbackSaveError: string | null
  favoriteTrackIds: string[]
  favoriteTracks: Track[]
  publishFavorites: (account: AccountContext, tracks: Track[]) => void
  playlistData: PlaylistData | null
  playerData: PlayerData | null
  playbackSnapshot: Versioned<PlaybackStateData> | null
  profile: AccountProfile | null
  generation: AbortSignal
  publishPlaylistChange: (
    account: AccountContext, update: (playlists: Playlist[]) => Playlist[], favoriteTrackIds?: string[],
  ) => void
  publishProfile: (account: AccountContext, profile: AccountProfile) => void
  publishPreference: <K extends keyof Preferences>(account: AccountContext, key: K, value: Preferences[K]) => void
  refreshAccount: () => Promise<void>
  removeAccount: (id: string) => Promise<void>
  logout: () => Promise<void>
  acceptLogin: (session: SessionView) => void
}

const guestSession: SessionView = { user: null, accounts: [], revision: 0, bindingRevision: 0 }
const emptyAccountData = {
  favoriteTracks: [] as Track[], favoriteTrackIds: [] as string[], playlistData: null, playerData: null, playbackSnapshot: null, profile: null,
}

function matchesSiteAccount(state: AccountState, account: AccountContext) {
  return state.isHydrated && !state.isSwitching && !state.generation.aborted &&
    state.session.user?.id === account.accountId && state.session.revision === account.revision
}

async function readAccountData(session: SessionView, signal: AbortSignal, onPlayback: (snapshot: Versioned<PlaybackStateData>) => void) {
  if (!session.user) return emptyAccountData
  const account = { accountId: session.user.id, revision: session.revision }
  const [favorites, lists, playback, profile, settings, uiState] = await Promise.all([
    requestJson<SiteFavorites>('/favorites', { account, signal, cache: 'no-store' }),
    requestJson<{ items: Playlist[] }>('/playlists', { account, signal, cache: 'no-store' }),
    readDevicePlayback(session.user).then((snapshot) => {
      onPlayback(snapshot)
      return snapshot
    }),
    readAccountProfile(account, signal),
    readSettings(account, signal),
    readDeviceUi(session.user),
  ])
  const favoriteTracks = favorites.items ?? []
  const playlistData = playlistDataFor(lists.items, favoriteTracks)
  return {
    favoriteTracks, favoriteTrackIds: favorites.trackIds, playlistData, profile,
    playerData: { ...playlistData, playback, settings, uiState },
  }
}

function sameAccountScope(left: SessionView, right: SessionView) {
  return left.user?.id === right.user?.id && left.revision === right.revision &&
    left.user?.storageKey === right.user?.storageKey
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

    function invalidateGeneration() {
      generation.abort()
      generation = new AbortController()
    }

    async function hydrateAccount(session: SessionView, signal: AbortSignal) {
      const readPlaylistVersion = playlistChange
      const readProfileVersion = profileChange
      const data = await readAccountData(session, signal, (playbackSnapshot) => {
        if (!signal.aborted && sameAccountScope(get().session, session)) set({ playbackSnapshot })
      })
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
          ...data, playlistData, playerData, accountDataError: null,
          generation: generation.signal,
          favoriteTracks: keepReadback ? previous.favoriteTracks : data.favoriteTracks,
          favoriteTrackIds: sameFavorites ? previous.favoriteTrackIds : ids,
          profile: sameScope && readProfileVersion !== profileChange ? previous.profile : data.profile,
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
        hydrationError: authErrorMessage(error, '登录状态加载失败，请重试。', '登录状态加载'),
        accountDataError: null,
      })
    }

    function publishSession(session: SessionView) {
      const previous = get()
      const changed = !sameAccountScope(previous.session, session)
      if (changed) invalidateGeneration()
      set({
        ...(changed ? { ...emptyAccountData, accountDataError: null } : {}),
        session, generation: generation.signal, isHydrated: true, hydrationError: null, isSwitching: false,
      })
    }

    async function loadAccountData(session: SessionView, signal: AbortSignal) {
      try {
        if (session.user) await hydrateAccount(session, signal)
      } catch (error) {
        if (!signal.aborted) set({ accountDataError: authErrorMessage(error, '音乐数据加载失败，请重试。', '加载本站音乐数据') })
        throw error
      }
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
        publishSession(session)
        await loadAccountData(session, controller.signal)
      }, (error: unknown) => {
        if (controller.signal.aborted) return
        recordHydrationError(error)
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

    function cancelRefresh() {
      refreshController?.abort()
      refreshController = undefined
      refresh = undefined
      queuedRefresh = undefined
    }

    function trackTransition(task: Promise<void>) {
      transition = task.finally(() => {
        transition = undefined
        set({ isSwitching: false })
      })
      return transition
    }

    function changeSession(run: (session: SessionView) => Promise<SessionView>, signingOut: boolean) {
      if (transition || !get().isHydrated) {
        return Promise.reject(new Error('账号正在切换，请稍后重试。'))
      }
      const { session } = get()
      cancelRefresh()
      return trackTransition((async () => {
        if (signingOut) {
          set({ isSwitching: true, playbackSaveError: null })
          const playback = getPlaybackScope()?.account
          if (playback && playback.accountId === session.user?.id && playback.revision === session.revision) {
            const player = usePlayerStore.getState()
            player.audioElement?.pause()
            player.pause()
            const [result] = await Promise.all([player.flushPlaybackState(), flushListeningHistory()])
            if (result === 'failed') set({ playbackSaveError: '旧账号的播放进度保存失败。' })
          }
        }
        let current
        try {
          current = await run(session)
        } catch (error) {
          try {
            current = await readSession()
            publishSession(current)
            if (!sameAccountScope(session, current) || !get().playerData) {
              await loadAccountData(current, generation.signal)
            }
          } catch (readError) {
            if (!current) recordHydrationError(readError)
          }
          throw error
        }
        publishSession(current)
        if (!sameAccountScope(session, current) || !get().playerData) {
          await loadAccountData(current, generation.signal).catch(() => {})
        }
      })())
    }

    return {
      ...emptyAccountData,
      session: guestSession,
      generation: generation.signal,
      isHydrated: false,
      isSwitching: false,
      hydrationError: null,
      accountDataError: null,
      playbackSaveError: null,
      publishPlaylistChange(account, update, favoriteTrackIds) {
        const state = get()
        if (!matchesSiteAccount(state, account)) return
        playlistChange++
        const playlists = update(state.playlistData?.playlists ?? [])
        const playlistData = playlistDataFor(playlists, state.favoriteTracks)
        set({
          playlistData, playerData: state.playerData && { ...state.playerData, ...playlistData },
          favoriteTrackIds: favoriteTrackIds ?? state.favoriteTrackIds,
        })
      },
      publishFavorites(account, favoriteTracks) {
        const state = get()
        if (!matchesSiteAccount(state, account)) return
        playlistChange++
        const playlistData = playlistDataFor(state.playlistData?.playlists ?? [], favoriteTracks)
        set({
          favoriteTracks, favoriteTrackIds: favoriteTracks.map(({ id }) => id),
          playlistData, playerData: state.playerData && { ...state.playerData, ...playlistData },
        })
      },
      publishProfile(account, profile) {
        if (!matchesSiteAccount(get(), account) || profile.accountId !== account.accountId) return
        profileChange++
        set({ profile })
      },
      publishPreference(account, key, value) {
        const state = get()
        if (!matchesSiteAccount(state, account) || !state.playerData) return
        if (state.playerData[key].version > value.version) return
        set({ playerData: { ...state.playerData, [key]: value } })
      },
      refreshAccount,
      removeAccount(id) {
        return changeSession((current) => requestJson<SessionView>(`/session/accounts/${encodeURIComponent(id)}`, {
          ...sessionOptions(current), method: 'DELETE',
        }), false)
      },
      logout() {
        return changeSession(async (current) => {
          await requestJson<void>('/session', { ...sessionOptions(current), method: 'DELETE' })
          return guestSession
        }, true)
      },
      acceptLogin(session) {
        if (transition) return
        const previous = get().session
        if (previous.user?.storageKey === session.user?.storageKey &&
            (previous.revision > session.revision || previous.bindingRevision > session.bindingRevision)) return
        const shouldLoad = !sameAccountScope(previous, session) || !get().playerData
        cancelRefresh()
        publishSession(session)
        if (shouldLoad) {
          const controller = new AbortController()
          refreshController = controller
          const task = loadAccountData(session, controller.signal).catch(() => {}).finally(() => {
            if (refresh === task) {
              refresh = undefined
              refreshController = undefined
            }
          })
          refresh = task
        }
      },
    }
  })
}

export const accountStore = createAccountStore()

export function getAccountContext(): AccountContext | null {
  const { session, isHydrated, isSwitching, generation } = accountStore.getState()
  return isHydrated && !isSwitching && session.user && !generation.aborted
    ? { accountId: session.user.id, revision: session.revision }
    : null
}

export function isCurrentAccount(account: AccountContext) {
  return matchesSiteAccount(accountStore.getState(), account)
}

export function accountGeneration(account: AccountContext) {
  const state = accountStore.getState()
  if (!matchesSiteAccount(state, account)) throw new DOMException('当前账号已切换', 'AbortError')
  return state.generation
}

export function useAccountState() {
  return useStore(accountStore)
}

export function useInitializeAccount() {
  useEffect(() => {
    const { isHydrated, hydrationError, refreshAccount } = accountStore.getState()
    if (!isHydrated && !hydrationError) void refreshAccount().catch(() => {})
    const refresh = () => { void refreshAccount().catch(() => {}) }
    const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('lunarchant.session') : null
    if (channel) channel.onmessage = refresh
    const unsubscribe = accountStore.subscribe((state, previous) => {
      if (!previous.isHydrated || !state.isHydrated) return
      if (!sameAccountScope(state.session, previous.session) || state.session.bindingRevision !== previous.session.bindingRevision) {
        channel?.postMessage('refresh')
      }
    })
    const onVisible = () => { if (document.visibilityState === 'visible') refresh() }
    let lastError: string | undefined
    const onAccountError = (event: Event) => {
      const { revision, error } = (event as CustomEvent<{ revision: string | null; error: ApiError }>).detail
      const state = accountStore.getState()
      if (state.session.user && (!revision || revision === String(state.session.revision))) {
        const key = `${state.session.revision}:${state.session.bindingRevision}:${error.code}`
        if (lastError === key) return
        lastError = key
        if (error.code === 'SESSION_EXPIRED') state.acceptLogin(guestSession)
        refresh()
      }
    }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('lunarchant:account-error', onAccountError)
    return () => {
      unsubscribe()
      channel?.close()
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('lunarchant:account-error', onAccountError)
    }
  }, [])
}
