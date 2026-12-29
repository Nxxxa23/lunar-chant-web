'use client'

import { useCallback, useEffect, useRef } from 'react'
import { useAccountState } from '@/features/auth/useAccountState'
import { useSettingsStore } from '@/features/settings/settingsStore'
import { isQualityProvider, qqQualityCandidates, type PlaybackQuality } from '@/shared/lib/playbackQuality'
import { notify } from '@/shared/api/notice'
import { fromProviderTrack } from '@/shared/lib/trackContract'
import { ApiError } from '@/shared/api/browser'
import type { MediaSource } from '@/shared/contracts'
import { getPlaybackScope } from './playbackPersistence'
import { readMediaFailure, resolveMedia } from './playerApi'
import { audioFailureMessage, playbackFailure } from './playbackFailure'
import { clearAnalyserRetry, cleanupAudioGraph, scheduleAnalyserRetry, setupOptionalAudioAnalyser, type RequiredAudioAnalyserRefs } from './audioAnalyser'
import { usePlayerStore } from './playerStore'
import { createListeningHistory } from './listeningHistory'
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
  const muted = usePlayerStore((state) => state.muted)
  const instance = usePlayerStore((state) => state.playInstance)
  const seek = usePlayerStore((state) => state.seekRevision)
  const provider = track?.source
  const preferredQuality = useSettingsStore((state) => isQualityProvider(provider) ? state.playbackQuality?.[provider] : undefined)
  const pendingTime = useRef<number | null>(null)
  const history = useRef<ReturnType<typeof createListeningHistory> | null>(null)
  const refreshed = useRef(false)
  const loadedSource = useRef<MediaSource | null>(null)
  const loadedPreference = useRef<PlaybackQuality | undefined>(undefined)
  const qqFallback = useRef<{ preference: PlaybackQuality | undefined; tried: Set<PlaybackQuality> } | null>(null)
  const requested = useRef<AbortController | null>(null)
  const scope = getPlaybackScope()
  const { session, isSwitching, playerData, accountDataError } = useAccountState()
  const binding = session.accounts.find((item) => item.provider === track?.source)
  const authorization = binding?.authorizationStatus === 'AUTHORIZED' ? binding.id + ':' + binding.credentialVersion : null
  const canPlay = !isSwitching && !!authorization && (playerData !== null || accountDataError !== null)

  useEffect(() => {
    const store = usePlayerStore.getState()
    store.setAudioElement(audioRef.current)
    function persist() {
      void history.current?.flush()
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
    if (audio) {
      audio.volume = volume
      audio.muted = muted
    }
  }, [volume, muted])

  useEffect(() => {
    const audio = audioRef.current
    if (!audio) return
    requested.current?.abort()
    refreshed.current = false
    loadedSource.current = null
    loadedPreference.current = undefined
    qqFallback.current = null
    usePlayerStore.getState().setMediaQuality(undefined)
    pendingTime.current = usePlayerStore.getState().currentTime || null
    audio.pause()
    audio.removeAttribute('src')
    audio.load()
    return () => {
      requested.current?.abort()
      void history.current?.finish()
      history.current = null
      clearAnalyserRetry(analyserRetryRef)
      cleanupAudioGraph(usePlayerStore.getState().setAudioAnalyser, {
        audioContextRef, mediaSourceRef, analyserRef, silentGainRef,
      })
    }
  }, [track, instance, scope, authorization])

  const diagnoseMediaFailure = useCallback((audio: HTMLAudioElement, error?: unknown) => {
    const mediaUrl = loadedSource.current?.mediaUrl
    const fallback = audioFailureMessage(audio.error, error)
    if (!mediaUrl || !scope) {
      failPlayback(audio, error, fallback)
      return
    }
    requested.current?.abort()
    const controller = new AbortController()
    requested.current = controller
    void readMediaFailure(mediaUrl, controller.signal).then((reason) => {
      if (!controller.signal.aborted && getPlaybackScope() === scope && loadedSource.current?.mediaUrl === mediaUrl) {
        failPlayback(audio, reason ?? error, fallback)
      }
    })
  }, [scope])

  useEffect(() => {
    const audio = audioRef.current
    if (!audio || !scope || !track?.source) return
    const switching = Boolean(loadedSource.current && loadedPreference.current !== preferredQuality)
    if (!canPlay || (!playing && !switching)) {
      audio.pause()
      return
    }
    if (!playing) audio.pause()
    const current = fromProviderTrack(track.source, track)
    if (!current) return
    const controller = new AbortController()
    requested.current?.abort()
    requested.current = controller

    async function prepare(element: HTMLAudioElement) {
      if ((switching || !element.getAttribute('src') || sourceExpired(loadedSource.current, element, element.currentTime)) && scope && current) {
        const confirmedQuality = current.provider === 'qq' && !switching && qqFallback.current?.preference === preferredQuality
          ? loadedSource.current?.quality : undefined
        const source = await resolveMedia(current, scope.account, controller.signal, false, confirmedQuality ?? preferredQuality)
        if (controller.signal.aborted || getPlaybackScope() !== scope) return
        const previous = loadedSource.current
        loadedPreference.current = preferredQuality
        if (!switching || !source.quality || source.quality !== previous?.quality || !!source.preview !== !!previous?.preview ||
            sourceExpired(previous, element, element.currentTime)) {
          if (switching) history.current?.suspend(element.seeking ? null : element.currentTime)
          if (source.preview && history.current) {
            void history.current.finish()
            history.current = null
          }
          pendingTime.current ??= switching ? element.currentTime : usePlayerStore.getState().currentTime
          loadedSource.current = source
          element.src = source.mediaUrl
        }
      }
      if (!controller.signal.aborted && getPlaybackScope() === scope && usePlayerStore.getState().isPlaying) await element.play()
    }
    void prepare(audio).catch((error: unknown) => {
      if (controller.signal.aborted || getPlaybackScope() !== scope || audio.error) return
      if (switching && loadedPreference.current !== preferredQuality) {
        notify({ message: '暂时无法切换音质，已保留当前音源', tone: 'warning' })
        return
      }
      if (error instanceof DOMException && error.name === 'NotSupportedError') diagnoseMediaFailure(audio, error)
      else failPlayback(audio, error)
    })
    return () => controller.abort()
  }, [track, instance, playing, scope, canPlay, authorization, diagnoseMediaFailure, preferredQuality])

  const renewSource = useCallback((audio: HTMLAudioElement, time: number, decodeFailure = false) => {
    if (!scope || !track?.source || getPlaybackScope() !== scope || !canPlay) return false
    const current = fromProviderTrack(track.source, track)
    if (!current) return false
    const quality = isQualityProvider(current.provider) ? useSettingsStore.getState().playbackQuality?.[current.provider] : undefined
    const previousQuality = loadedSource.current?.quality
    let candidates: (PlaybackQuality | undefined)[] = [quality]
    if (current.provider === 'qq') {
      if (decodeFailure) {
        if (!previousQuality) return false
        if (!qqFallback.current || qqFallback.current.preference !== quality) qqFallback.current = { preference: quality, tried: new Set() }
        qqFallback.current.tried.add(previousQuality)
        candidates = qqQualityCandidates(previousQuality).filter((candidate) => !qqFallback.current?.tried.has(candidate))
        if (!candidates.length) return false
      } else if (qqFallback.current?.preference === quality && previousQuality) {
        candidates = [previousQuality]
      }
    }
    const controller = new AbortController()
    requested.current?.abort()
    requested.current = controller
    pendingTime.current = time
    refreshed.current = true
    history.current?.suspend(audio.seeking ? null : audio.currentTime)
    audio.pause()
    audio.removeAttribute('src')
    audio.load()
    async function replaceSource() {
      if (!current || !scope) return
      let source: MediaSource | undefined
      for (const candidate of candidates) {
        if (decodeFailure && candidate) qqFallback.current?.tried.add(candidate)
        try {
          const resolved = await resolveMedia(current, scope.account, controller.signal, true, candidate)
          if (controller.signal.aborted || getPlaybackScope() !== scope) return
          if (decodeFailure && resolved.quality && resolved.quality !== candidate && qqFallback.current?.tried.has(resolved.quality)) continue
          source = resolved
          break
        } catch (error) {
          if (!decodeFailure || !(error instanceof ApiError) || !['SOURCE_NOT_FOUND', 'QQ_QUALITY_UNAVAILABLE'].includes(error.code)) throw error
        }
      }
      if (!source) throw new DOMException('浏览器无法解码这首歌的可用音源。', 'NotSupportedError')
      if (controller.signal.aborted || getPlaybackScope() !== scope) return
      if (source.preview && history.current) {
        void history.current.finish()
        history.current = null
      }
      loadedSource.current = source
      loadedPreference.current = quality
      audio.src = source.mediaUrl
      if (usePlayerStore.getState().isPlaying) await audio.play()
    }
    void replaceSource().catch((error: unknown) => {
      if (controller.signal.aborted || getPlaybackScope() !== scope || audio.error) return
      if (error instanceof DOMException && error.name === 'NotSupportedError') diagnoseMediaFailure(audio, error)
      else failPlayback(audio, error)
    })
    return true
  }, [scope, track, canPlay, diagnoseMediaFailure])

  useEffect(() => {
    const audio = audioRef.current
    if (!audio) return
    pendingTime.current = usePlayerStore.getState().currentTime
    // 换源期间没有 src，拖动只更新目标位置，等新音源加载后再跳转。
    if (!audio.getAttribute('src')) return
    history.current?.suspend(audio.seeking ? null : audio.currentTime)
    if (sourceExpired(loadedSource.current, audio, pendingTime.current)) {
      renewSource(audio, pendingTime.current)
      return
    }
    if (audio.readyState >= 1) applyPendingSeekTime(audio, pendingTime, getSafeAudioDuration(audio.duration, track?.duration))
  }, [seek, track, renewSource])

  function restore(audio: HTMLAudioElement) {
    if (!audio.getAttribute('src') || getPlaybackScope() !== scope) return
    const duration = getSafeAudioDuration(audio.duration, track?.duration)
    const time = applyPendingSeekTime(audio, pendingTime, duration)
    usePlayerStore.getState().setMediaQuality(loadedSource.current?.quality, loadedSource.current?.preview)
    usePlayerStore.getState().setPlaybackTime(time ?? audio.currentTime, duration)
  }

  return <audio
    ref={audioRef}
    preload="metadata"
    onLoadedMetadata={(event) => restore(event.currentTarget)}
    onCanPlay={(event) => restore(event.currentTarget)}
    onPlaying={(event) => {
      const audio = event.currentTarget
      const mediaUrl = loadedSource.current?.mediaUrl
      if (!mediaUrl || audio.getAttribute('src') !== mediaUrl || audio.paused ||
          !track?.source || !scope || getPlaybackScope() !== scope || usePlayerStore.getState().playInstance !== instance) return
      refreshed.current = false
      usePlayerStore.getState().setPlaybackError(null)
      const current = fromProviderTrack(track.source, track)
      if (!history.current && current && !loadedSource.current?.preview) {
        history.current = createListeningHistory(current, mediaUrl, () => audio.seeking ? null : audio.currentTime)
      }
      const refs: RequiredAudioAnalyserRefs = { audioContextRef, mediaSourceRef, analyserRef, silentGainRef, analyserRetryRef }
      const setAudioAnalyser = usePlayerStore.getState().setAudioAnalyser
      setupOptionalAudioAnalyser(event.currentTarget, setAudioAnalyser, refs)
      if (!analyserRef.current) scheduleAnalyserRetry(event.currentTarget, setAudioAnalyser, refs)
      history.current?.resume(audio.currentTime)
    }}
    onWaiting={({ currentTarget: audio }) => history.current?.suspend(audio.seeking ? null : audio.currentTime)}
    onSeeking={() => history.current?.suspend(null)}
    onSeeked={({ currentTarget: audio }) => {
      if (!audio.paused && audio.readyState >= 3) history.current?.resume(audio.currentTime)
    }}
    onPause={({ currentTarget: audio }) => {
      history.current?.suspend(audio.seeking ? null : audio.currentTime)
      void history.current?.flush()
    }}
    onEnded={({ currentTarget: audio }) => {
      history.current?.suspend(audio.currentTime)
      void history.current?.flush()
      if (scope && getPlaybackScope() === scope) usePlayerStore.getState().next()
    }}
    onTimeUpdate={(event) => {
      const audio = event.currentTarget
      if (!scope || getPlaybackScope() !== scope || !audio.getAttribute('src') || shouldWaitForPendingSeek(audio, pendingTime)) return
      usePlayerStore.getState().setPlaybackTime(audio.currentTime, getSafeAudioDuration(audio.duration, track?.duration))
      if (!audio.paused && !audio.seeking && audio.readyState >= 3) {
        history.current?.tick(audio.currentTime)
      }
    }}
    onError={(event) => {
      const audio = event.currentTarget
      if (!scope || !track?.source || !audio.getAttribute('src') || getPlaybackScope() !== scope) return
      const time = pendingTime.current ?? usePlayerStore.getState().currentTime
      if (track.source === 'qq' && (audio.error?.code === 3 || audio.error?.code === 4) && renewSource(audio, time, true)) return
      if (refreshed.current) {
        diagnoseMediaFailure(audio)
        return
      }
      renewSource(audio, time)
    }}
  />
}

function sourceExpired(source: MediaSource | null, audio: HTMLAudioElement, time: number) {
  if (!source || Date.parse(source.expiresAt) > Date.now() + 3000) return false
  for (let index = 0; index < audio.buffered.length; index++) {
    if (time >= audio.buffered.start(index) && time < audio.buffered.end(index)) return false
  }
  return true
}

function failPlayback(audio: HTMLAudioElement, error?: unknown, fallback = audioFailureMessage(audio.error, error)) {
  const player = usePlayerStore.getState()
  player.setMediaQuality(undefined)
  audio.removeAttribute('src')
  audio.load()
  if (error instanceof ApiError && (error.code === 'PLATFORM_REAUTH_REQUIRED' || error.code === 'PLATFORM_ACCOUNT_REQUIRED')) {
    const scope = getPlaybackScope()
    const source = player.currentTrack?.source
    if (scope) scope.bindings = scope.bindings.flatMap((binding) => {
      if (binding.provider !== source) return [binding]
      return error.code === 'PLATFORM_ACCOUNT_REQUIRED' ? [] : [{ ...binding, authorizationStatus: 'REAUTH_REQUIRED' as const }]
    })
    player.skipUnavailable()
    return
  }
  player.pause()
  if (error instanceof DOMException && error.name === 'AbortError') return
  player.setPlaybackError(playbackFailure(error, fallback))
}
