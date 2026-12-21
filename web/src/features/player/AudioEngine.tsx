'use client'

import { useEffect, useRef } from 'react'
import { fromProviderTrack } from '@/shared/lib/trackContract'
import { getPlaybackScope } from './playbackPersistence'
import { resolveMedia } from './playerApi'
import { clearAnalyserRetry, cleanupAudioGraph, scheduleAnalyserRetry, setupOptionalAudioAnalyser, type RequiredAudioAnalyserRefs } from './audioAnalyser'
import { usePlayerStore } from './playerStore'
import { createListeningHistory, naturalPlaybackDelta } from './listeningHistory'
import { applyPendingSeekTime, getSafeAudioDuration, shouldWaitForPendingSeek } from './audioPlaybackState'

export function AudioEngine() {
  const audioRef = useRef<HTMLAudioElement>(null)
  const audioContextRef = useRef<AudioContext | null>(null)
  const mediaSourceRef = useRef<MediaStreamAudioSourceNode | null>(null)
  const analyserRef = useRef<AnalyserNode | null>(null)
  const silentGainRef = useRef<GainNode | null>(null)
  const analyserRetryRef = useRef<number | null>(null)
  const track = usePlayerStore((state) => state.currentTrack)
  const playing = usePlayerStore((state) => state.isPlaying)
  const volume = usePlayerStore((state) => state.volume)
  const instance = usePlayerStore((state) => state.playInstance)
  const seek = usePlayerStore((state) => state.seekRevision)
  const pendingTime = useRef<number | null>(null)
  const lastTime = useRef<number | null>(null)
  const history = useRef<ReturnType<typeof createListeningHistory> | null>(null)
  const refreshed = useRef(false)
  const requested = useRef<AbortController | null>(null)
  const scope = getPlaybackScope()

  useEffect(() => {
    const store = usePlayerStore.getState()
    store.setAudioElement(audioRef.current)
    function persist() {
      history.current?.flush()
      void usePlayerStore.getState().flushPlaybackState(true)
    }
    function visibilityChanged() {
      if (document.visibilityState === 'hidden') persist()
    }
    window.addEventListener('pagehide', persist)
    document.addEventListener('visibilitychange', visibilityChanged)
    return () => {
      window.removeEventListener('pagehide', persist)
      document.removeEventListener('visibilitychange', visibilityChanged)
      store.setAudioElement(null)
    }
  }, [])

  useEffect(() => {
    const audio = audioRef.current
    if (audio) audio.volume = volume
  }, [volume])

  useEffect(() => {
    const audio = audioRef.current
    if (!audio) return
    requested.current?.abort()
    history.current?.flush()
    history.current = null
    lastTime.current = null
    refreshed.current = false
    pendingTime.current = usePlayerStore.getState().currentTime || null
    audio.pause()
    audio.removeAttribute('src')
    audio.load()
    return () => {
      requested.current?.abort()
      clearAnalyserRetry(analyserRetryRef)
      cleanupAudioGraph(usePlayerStore.getState().setAudioAnalyser, {
        audioContextRef, mediaSourceRef, analyserRef, silentGainRef,
      })
    }
  }, [track, instance, scope])

  useEffect(() => {
    const audio = audioRef.current
    if (!audio || !scope || !track?.source) return
    if (!playing) {
      audio.pause()
      return
    }
    const current = fromProviderTrack(track.source, track)
    if (!current) return
    const controller = new AbortController()
    requested.current?.abort()
    requested.current = controller

    async function prepare(element: HTMLAudioElement) {
      if (!element.getAttribute('src') && scope && current) {
        const source = await resolveMedia(current, scope.account, controller.signal)
        if (controller.signal.aborted || getPlaybackScope() !== scope) return
        element.src = source.mediaUrl
      }
      if (!controller.signal.aborted && getPlaybackScope() === scope) await element.play()
    }
    void prepare(audio).catch(() => {
      if (!controller.signal.aborted && getPlaybackScope() === scope) usePlayerStore.getState().pause()
    })
    return () => controller.abort()
  }, [track, instance, playing, scope])

  useEffect(() => {
    const audio = audioRef.current
    if (!audio) return
    pendingTime.current = usePlayerStore.getState().currentTime
    lastTime.current = null
    if (audio.readyState >= 1) applyPendingSeekTime(audio, pendingTime, getSafeAudioDuration(audio.duration, track?.duration))
  }, [seek, track])

  function restore(audio: HTMLAudioElement) {
    if (!audio.getAttribute('src') || getPlaybackScope() !== scope) return
    const duration = getSafeAudioDuration(audio.duration, track?.duration)
    const time = applyPendingSeekTime(audio, pendingTime, duration)
    usePlayerStore.getState().setPlaybackTime(time ?? audio.currentTime, duration)
  }

  return <audio
    ref={audioRef}
    preload="metadata"
    onLoadedMetadata={(event) => restore(event.currentTarget)}
    onCanPlay={(event) => restore(event.currentTarget)}
    onPlaying={(event) => {
      if (!track?.source || !scope || getPlaybackScope() !== scope) return
      const current = fromProviderTrack(track.source, track)
      if (!history.current && current) {
        history.current = createListeningHistory(current)
        history.current.flush()
      }
      const refs: RequiredAudioAnalyserRefs = { audioContextRef, mediaSourceRef, analyserRef, silentGainRef, analyserRetryRef }
      const setAudioAnalyser = usePlayerStore.getState().setAudioAnalyser
      setupOptionalAudioAnalyser(event.currentTarget, setAudioAnalyser, refs)
      if (!analyserRef.current) scheduleAnalyserRetry(event.currentTarget, setAudioAnalyser, refs)
      lastTime.current = event.currentTarget.currentTime
    }}
    onWaiting={() => { lastTime.current = null }}
    onSeeking={() => { lastTime.current = null }}
    onPause={() => { lastTime.current = null; history.current?.flush() }}
    onEnded={() => {
      history.current?.flush()
      if (scope && getPlaybackScope() === scope) usePlayerStore.getState().next()
    }}
    onTimeUpdate={(event) => {
      const audio = event.currentTarget
      if (!scope || getPlaybackScope() !== scope || !audio.getAttribute('src') || shouldWaitForPendingSeek(audio, pendingTime)) return
      usePlayerStore.getState().setPlaybackTime(audio.currentTime, getSafeAudioDuration(audio.duration, track?.duration))
      if (!audio.paused && !audio.seeking && audio.readyState >= 3) {
        history.current?.add(naturalPlaybackDelta(lastTime.current, audio.currentTime))
        lastTime.current = audio.currentTime
      }
    }}
    onError={(event) => {
      const audio = event.currentTarget
      if (!scope || !track?.source || !audio.getAttribute('src') || getPlaybackScope() !== scope) return
      const trackDto = fromProviderTrack(track.source, track)
      if (refreshed.current || !trackDto) {
        usePlayerStore.getState().pause()
        return
      }
      refreshed.current = true
      const controller = new AbortController()
      requested.current?.abort()
      requested.current = controller
      pendingTime.current = usePlayerStore.getState().currentTime || null
      void resolveMedia(trackDto, scope.account, controller.signal, true).then(async (source) => {
        if (controller.signal.aborted || getPlaybackScope() !== scope) return
        audio.src = source.mediaUrl
        if (usePlayerStore.getState().isPlaying) await audio.play()
      }).catch(() => {
        if (!controller.signal.aborted && getPlaybackScope() === scope) usePlayerStore.getState().pause()
      })
    }}
  />
}
