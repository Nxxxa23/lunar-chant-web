import { create } from 'zustand'
import { canPlay, playbackUnavailable } from './playbackAuthorization'
import { fromProviderTrack, toViewTrack } from '@/shared/lib/trackContract'
import { persistPlayback, type PlaybackSaveResult } from './playbackPersistence'
import type { PlaybackFailure } from './playbackFailure'
import type { MediaSource, PlaybackStateData } from '@/shared/contracts'
import type { Track } from '@/shared/types'

export type PlayMode = 'sequence' | 'shuffle' | 'repeat-one'

interface PlayerStore {
  currentTrack: Track | null
  queue: Track[]
  queueIndex: number
  muted: boolean
  playMode: PlayMode
  isPlaying: boolean
  playbackError: PlaybackFailure | null
  mediaQuality: MediaSource['quality']
  mediaPreview: boolean
  currentTime: number
  duration: number
  volume: number
  playInstance: number
  seekRevision: number
  audioElement: HTMLAudioElement | null
  audioAnalyser: AnalyserNode | null
  hydratePlaybackState: (playbackState: PlaybackStateData) => void
  playTrack: (track: Track, queue?: Track[], index?: number) => void
  setQueue: (queue: Track[], index?: number) => void
  setMuted: (muted: boolean) => void
  toggleMute: () => void
  skipUnavailable: () => void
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
  setPlaybackError: (playbackError: PlaybackFailure | null) => void
  setMediaQuality: (mediaQuality: MediaSource['quality'], mediaPreview?: boolean) => void
  resetAccount: () => void
  flushPlaybackState: (keepalive?: boolean) => Promise<PlaybackSaveResult>
}

const canonicalQueues = new WeakMap<Track[], PlaybackStateData['queue']>()
function canonical(track: Track) {
  const item = track.source && fromProviderTrack(track.source, track)
  if (!item) throw new Error('歌曲缺少来源信息')
  return item
}

function snapshot(state: PlayerStore): PlaybackStateData {
  let queue = canonicalQueues.get(state.queue)
  if (!queue) {
    queue = state.queue.map(canonical)
    canonicalQueues.set(state.queue, queue)
  }
  return {
    currentTrack: state.currentTrack ? canonical(state.currentTrack) : null,
    queue,
    muted: state.muted,
    queueIndex: state.queueIndex,
    currentTimeMs: Math.max(0, Math.round(state.currentTime * 1000)),
    volume: state.volume,
    mode: state.playMode,
  }
}

function locate(queue: Track[], track: Track | null, index?: number) {
  if (!track) return -1
  if (index !== undefined && queue[index]?.id === track.id) return index
  const exact = queue.indexOf(track)
  return exact < 0 ? queue.findIndex((item) => item.id === track.id) : exact
}

function step(state: PlayerStore, direction: 1 | -1, skip = false) {
  const { queue, queueIndex, currentTrack, playMode } = state
  if (!currentTrack) return
  if (direction === 1 && playMode === 'repeat-one') {
    if (!skip && canPlay(currentTrack.source)) state.playTrack(currentTrack, queue, queueIndex)
    else {
      state.pause()
      playbackUnavailable(currentTrack.source)
    }
    return
  }
  const random = playMode === 'shuffle' && direction === 1
  const start = queueIndex < 0 && direction < 0 ? 0 : queueIndex
  let selected = -1
  let count = 0
  // 随机模式在可播放的位置中等概率抽取，保留同曲的不同位置。
  for (let offset = 1; offset <= queue.length; offset++) {
    const index = (start + offset * direction + queue.length) % queue.length
    if (index === queueIndex && (skip || selected !== -1)) break
    if (!canPlay(queue[index].source)) continue
    if (!random || Math.random() < 1 / ++count) selected = index
    if (!random) break
  }
  if (selected === -1) {
    state.pause()
    playbackUnavailable(currentTrack.source, true)
    return
  }
  state.playTrack(queue[selected], queue, selected)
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
  queueIndex: -1,
  muted: false,
  playMode: 'sequence',
  isPlaying: false,
  playbackError: null,
  mediaQuality: undefined,
  mediaPreview: false,
  currentTime: 0,
  duration: 0,
  volume: 0.85,
  playInstance: 0,
  seekRevision: 0,
  audioElement: null,
  audioAnalyser: null,

  hydratePlaybackState: ({ queue, queueIndex, currentTrack, currentTimeMs, volume, mode, muted }) => {
    const track = currentTrack ? toViewTrack(currentTrack) : null
    const restoredQueue = queue.map((item) => toViewTrack(item))
    canonicalQueues.set(restoredQueue, queue)
    set({
      currentTrack: track, queue: restoredQueue, queueIndex, muted,
      currentTime: track ? Math.min(currentTimeMs / 1000, track.duration || Infinity) : 0,
      playMode: mode, volume, duration: track?.duration ?? 0,
      isPlaying: false, playInstance: get().playInstance + 1,
      mediaQuality: undefined,
      mediaPreview: false,
    })
  },

  playTrack(track, queue = get().queue, index) {
    if (!canPlay(track.source)) return playbackUnavailable(track.source)
    set({ currentTrack: track, queue, queueIndex: locate(queue, track, index),
      isPlaying: true, playbackError: null, mediaQuality: undefined, mediaPreview: false, playInstance: get().playInstance + 1,
      currentTime: 0, duration: track.duration })
    void persistPlaybackStateNow(get)
  },

  setQueue(queue, index) {
    set({ queue, queueIndex: locate(queue, get().currentTrack, index) })
    void persistPlaybackStateNow(get)
  },

  setPlayMode(playMode) {
    set({ playMode })
    void persistPlaybackStateNow(get)
  },

  togglePlay() { if (get().isPlaying) get().pause(); else get().play() },

  play() {
    const track = get().currentTrack
    if (!track) return
    if (!canPlay(track.source)) return playbackUnavailable(track.source)
    set({ isPlaying: true, playbackError: null })
  },

  pause() {
    set({ isPlaying: false })
    void persistPlaybackStateNow(get)
  },

  next: () => step(get(), 1),
  previous: () => step(get(), -1),
  skipUnavailable: () => step(get(), 1, true),

  seek: (time) => {
    set((state) => ({ currentTime: Math.min(Math.max(0, time), state.duration || Infinity), seekRevision: state.seekRevision + 1 }))
    void persistPlaybackStateNow(get)
  },

  setMuted(muted) {
    set({ muted })
    void persistPlaybackStateNow(get)
  },
  toggleMute: () => get().setMuted(!get().muted),

  setVolume: (volume) => {
    set({ volume: Math.min(1, Math.max(0, volume)), muted: false })
    persistPlaybackStateSoon(get, 300)
  },

  setPlaybackTime: (currentTime, duration) => {
    set({ currentTime, duration })
    persistPlaybackStateSoon(get, 1000)
  },

  setAudioElement: (audioElement) => set({ audioElement }),

  setAudioAnalyser: (audioAnalyser) => set({ audioAnalyser }),

  setPlaybackError: (playbackError) => set({ playbackError }),
  setMediaQuality: (mediaQuality, mediaPreview = false) => set({ mediaQuality, mediaPreview }),
  resetAccount: () => set((state) => ({ currentTrack: null, queue: [], queueIndex: -1, muted: false, isPlaying: false,
    playbackError: null, mediaQuality: undefined, mediaPreview: false, duration: 0, currentTime: 0, volume: 0.85, playMode: 'sequence', playInstance: state.playInstance + 1 })),

  flushPlaybackState: () => persistPlaybackStateNow(get, true),
}))
