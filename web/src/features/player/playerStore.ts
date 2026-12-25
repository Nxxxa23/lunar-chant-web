import { create } from 'zustand'
import { fromProviderTrack } from '@/shared/lib/trackContract'
import { persistPlayback, type PlaybackSaveResult } from './playbackPersistence'
import type { PersistedPlaybackState, Track } from '@/shared/types'

export type PlayMode = 'sequence' | 'shuffle' | 'repeat-one'

interface PlayerStore {
  currentTrack: Track | null
  queue: Track[]
  playMode: PlayMode
  isPlaying: boolean
  playbackError: string | null
  currentTime: number
  duration: number
  volume: number
  playInstance: number
  seekRevision: number
  audioElement: HTMLAudioElement | null
  audioAnalyser: AnalyserNode | null
  hydratePlaybackState: (playbackState: PersistedPlaybackState, tracks: Track[]) => void
  playTrack: (track: Track, queue?: Track[]) => void
  setQueue: (queue: Track[]) => void
  setPlayMode: (playMode: PlayMode) => void
  togglePlay: () => void
  play: () => void
  pause: () => void
  next: () => void
  previous: () => void
  seek: (time: number) => void
  setVolume: (volume: number) => void
  setPlaybackTime: (currentTime: number, duration: number) => void
  setAudioElement: (audioElement: HTMLAudioElement | null) => void
  setAudioAnalyser: (audioAnalyser: AnalyserNode | null) => void
  setPlaybackError: (playbackError: string | null) => void
  resetAccount: () => void
  flushPlaybackState: (keepalive?: boolean) => Promise<PlaybackSaveResult>
}

function snapshot(state: PlayerStore) {
  const canonical = (track: Track) => track.source ? fromProviderTrack(track.source, track) : null
  return {
    currentTrack: state.currentTrack ? canonical(state.currentTrack) : null,
    queue: state.queue.flatMap((track) => {
      const item = canonical(track)
      return item ? [item] : []
    }),
    currentTimeMs: Math.max(0, Math.round(state.currentTime * 1000)),
    volume: state.volume,
    mode: state.playMode,
  }
}

function persistPlaybackStateSoon(get: () => PlayerStore, delay: number) {
  return persistPlayback(() => snapshot(get()), delay)
}

function persistPlaybackStateNow(get: () => PlayerStore, keepalive = false) {
  return persistPlayback(() => snapshot(get()), 0, keepalive)
}

// 播放器 store 是 UI、AudioEngine 和全屏播放页之间的共享状态中心。
export const usePlayerStore = create<PlayerStore>((set, get) => ({
  currentTrack: null,
  queue: [],
  playMode: 'sequence',
  isPlaying: false,
  playbackError: null,
  currentTime: 0,
  duration: 0,
  volume: 0.85,
  playInstance: 0,
  seekRevision: 0,
  audioElement: null,
  audioAnalyser: null,

  hydratePlaybackState: (playbackState, tracks) => {
    // 优先用当前曲库里的最新 Track 补全队列；如果曲库缺失，再退回持久化快照。
    const trackMap = new Map([...playbackState.queueTracks, ...tracks].map((track) => [track.id, track]))
    const queueFromIds = playbackState.queueTrackIds.map((trackId) => trackMap.get(trackId)).filter(Boolean) as Track[]
    const queue = queueFromIds.length > 0 ? queueFromIds : playbackState.queueTracks
    const currentTrack = playbackState.currentTrackId
      ? trackMap.get(playbackState.currentTrackId) ?? playbackState.currentTrack
      : playbackState.currentTrack
    const restoredCurrentTime = currentTrack ? Math.min(playbackState.currentTime, currentTrack.duration || playbackState.currentTime) : 0

    set({
      currentTrack,
      queue,
      playMode: playbackState.playMode,
      isPlaying: false,
      playInstance: get().playInstance + 1,
      currentTime: restoredCurrentTime,
      duration: currentTrack?.duration ?? 0,
      volume: playbackState.volume,
    })
  },

  playTrack: (track, queue) =>
    set((state) => {
      const isSameTrack = state.currentTrack?.id === track.id
      const nextState = {
        currentTrack: track,
        queue: queue ?? state.queue,
        isPlaying: true,
        playbackError: null,
        playInstance: state.playInstance + 1,
        currentTime: isSameTrack ? state.currentTime : 0,
        duration: track.duration,
      }

      queueMicrotask(() => persistPlaybackStateNow(get))
      return nextState
    }),

  setQueue: (queue) => {
    set({ queue })
    persistPlaybackStateNow(get)
  },

  setPlayMode: (playMode) => {
    set({ playMode })
    persistPlaybackStateNow(get)
  },

  togglePlay: () => {
    set((state) => ({ isPlaying: Boolean(state.currentTrack) && !state.isPlaying, playbackError: null }))
    persistPlaybackStateNow(get)
  },

  play: () => {
    set((state) => ({ isPlaying: Boolean(state.currentTrack), playbackError: null }))
    persistPlaybackStateNow(get)
  },

  pause: () => {
    set({ isPlaying: false })
    persistPlaybackStateNow(get)
  },

  next: () => {
    const { currentTrack, queue, playMode } = get()

    if (!currentTrack || queue.length === 0) {
      return
    }

    if (playMode === 'repeat-one' || queue.length === 1) {
      // repeat-one 通过替换一个浅拷贝触发 AudioEngine 重新从 0 秒播放当前歌曲。
      set({
        currentTrack: { ...currentTrack },
        queue,
        isPlaying: true,
        playbackError: null,
        playInstance: get().playInstance + 1,
        currentTime: 0,
        duration: currentTrack.duration,
      })
      persistPlaybackStateNow(get)
      return
    }

    if (playMode === 'shuffle') {
      const candidates = queue.filter((track) => track.id !== currentTrack.id)
      const nextTrack = candidates[Math.floor(Math.random() * candidates.length)] ?? currentTrack

      get().playTrack(nextTrack, queue)
      return
    }

    const currentIndex = queue.findIndex((track) => track.id === currentTrack.id)
    const nextTrack = queue[(currentIndex + 1) % queue.length]

    if (nextTrack) {
      get().playTrack(nextTrack, queue)
    }
  },

  previous: () => {
    const { currentTrack, queue } = get()

    if (!currentTrack || queue.length === 0) {
      return
    }

    const currentIndex = queue.findIndex((track) => track.id === currentTrack.id)
    const previousIndex = currentIndex <= 0 ? queue.length - 1 : currentIndex - 1
    const previousTrack = queue[previousIndex]

    if (previousTrack) {
      get().playTrack(previousTrack, queue)
    }
  },

  seek: (time) => {
    set((state) => ({ currentTime: Math.min(Math.max(0, time), state.duration || Infinity), seekRevision: state.seekRevision + 1 }))
    persistPlaybackStateSoon(get, 300)
  },

  setVolume: (volume) => {
    set({ volume: Math.min(1, Math.max(0, volume)) })
    persistPlaybackStateSoon(get, 300)
  },

  setPlaybackTime: (currentTime, duration) => {
    set({ currentTime, duration })
    persistPlaybackStateSoon(get, 1000)
  },

  setAudioElement: (audioElement) => set({ audioElement }),

  setAudioAnalyser: (audioAnalyser) => set({ audioAnalyser }),

  setPlaybackError: (playbackError) => set({ playbackError }),
  resetAccount: () => set((state) => ({ currentTrack: null, queue: [], isPlaying: false,
    playbackError: null, duration: 0, currentTime: 0, volume: 0.85, playMode: 'sequence', playInstance: state.playInstance + 1 })),

  flushPlaybackState: (keepalive) => persistPlaybackStateNow(get, keepalive),
}))
