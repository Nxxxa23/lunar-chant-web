import type { MutableRefObject } from 'react'

interface AudioElementWithCaptureStream extends HTMLAudioElement {
  captureStream?: () => MediaStream
  mozCaptureStream?: () => MediaStream
}

interface AudioAnalyserDiagnostic {
  stage: string
  captureStreamSupported: boolean
  mozCaptureStreamSupported: boolean
  readyState: number
  paused: boolean
  currentSrcHost: string | null
  hasStream?: boolean
  streamAudioTrackCount?: number
  analyserCreated?: boolean
  audioContextState?: AudioContextState
  errorName?: string
  errorMessage?: string
}

export interface AudioAnalyserRefs {
  audioContextRef: MutableRefObject<AudioContext | null>
  mediaSourceRef: MutableRefObject<MediaStreamAudioSourceNode | null>
  analyserRef: MutableRefObject<AnalyserNode | null>
  silentGainRef: MutableRefObject<GainNode | null>
  analyserRetryRef?: MutableRefObject<number | null>
}

export interface RequiredAudioAnalyserRefs extends AudioAnalyserRefs {
  analyserRetryRef: MutableRefObject<number | null>
}

const MIN_ANALYSER_READY_STATE = HTMLMediaElement.HAVE_CURRENT_DATA

export async function startAudioPlayback(
  audio: HTMLAudioElement,
  setAudioAnalyser: (audioAnalyser: AnalyserNode | null) => void,
  refs: RequiredAudioAnalyserRefs,
) {
  await audio.play()
  setupOptionalAudioAnalyser(audio, setAudioAnalyser, refs)

  if (!refs.analyserRef.current) {
    scheduleAnalyserRetry(audio, setAudioAnalyser, refs)
  }
}

export function scheduleAnalyserRetry(
  audio: HTMLAudioElement,
  setAudioAnalyser: (audioAnalyser: AnalyserNode | null) => void,
  refs: RequiredAudioAnalyserRefs,
) {
  clearAnalyserRetry(refs.analyserRetryRef)

  let attempts = 0

  // 部分远程流在 play 后才暴露 captureStream，短暂重试能让频谱更稳定地接上。
  const runRetry = () => {
    if (refs.analyserRef.current) {
      refs.analyserRetryRef.current = null
      return
    }

    attempts += 1
    setupOptionalAudioAnalyser(audio, setAudioAnalyser, refs)

    if (!refs.analyserRef.current && attempts < 5) {
      refs.analyserRetryRef.current = window.setTimeout(runRetry, 120)
      return
    }

    refs.analyserRetryRef.current = null
  }

  refs.analyserRetryRef.current = window.setTimeout(runRetry, 60)
}

export function setupOptionalAudioAnalyser(
  audio: HTMLAudioElement,
  setAudioAnalyser: (audioAnalyser: AnalyserNode | null) => void,
  refs: AudioAnalyserRefs,
) {
  try {
    if (audio.readyState < MIN_ANALYSER_READY_STATE) {
      return
    }

    const analyser = ensureAudioAnalyser(audio, refs)

    if (!analyser) {
      logAudioAnalyserDiagnostic(audio, {
        stage: 'capture-stream-unavailable',
        hasStream: false,
        analyserCreated: false,
      })
      setAudioAnalyser(null)
      return
    }

    if (refs.audioContextRef.current?.state === 'suspended') {
      void refs.audioContextRef.current.resume()
    }

    setAudioAnalyser(analyser)
    logAudioAnalyserDiagnostic(audio, {
      stage: 'analyser-ready',
      hasStream: true,
      analyserCreated: true,
      audioContextState: refs.audioContextRef.current?.state,
    })
  } catch (error) {
    logAudioAnalyserDiagnostic(audio, {
      stage: 'analyser-error',
      analyserCreated: false,
      errorName: error instanceof Error ? error.name : 'UnknownError',
      errorMessage: error instanceof Error ? error.message : 'Unknown analyser setup error',
    })
    cleanupAudioGraph(setAudioAnalyser, refs)
  }
}

function ensureAudioAnalyser(audio: HTMLAudioElement, refs: AudioAnalyserRefs) {
  if (refs.analyserRef.current) {
    return refs.analyserRef.current
  }

  const AudioContextConstructor =
    window.AudioContext ?? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext

  if (!AudioContextConstructor) {
    throw new Error('当前环境不支持 Web Audio API')
  }

  const captureStream = getAudioCaptureStream(audio)

  if (!captureStream) {
    return null
  }

  logAudioAnalyserDiagnostic(audio, {
    stage: 'capture-stream-created',
    hasStream: true,
    streamAudioTrackCount: captureStream.getAudioTracks().length,
    analyserCreated: false,
  })

  const audioContext = new AudioContextConstructor()
  const mediaSource = audioContext.createMediaStreamSource(captureStream)
  const analyser = audioContext.createAnalyser()
  const silentGain = audioContext.createGain()

  // 分析节点接到静音 Gain，既能驱动 analyser，又不会把声音播放第二遍。
  analyser.fftSize = 2048
  analyser.smoothingTimeConstant = 0.82
  silentGain.gain.value = 0
  mediaSource.connect(analyser)
  analyser.connect(silentGain)
  silentGain.connect(audioContext.destination)

  refs.audioContextRef.current = audioContext
  refs.mediaSourceRef.current = mediaSource
  refs.analyserRef.current = analyser
  refs.silentGainRef.current = silentGain

  return analyser
}

export function cleanupAudioGraph(
  setAudioAnalyser: (audioAnalyser: AnalyserNode | null) => void,
  refs: AudioAnalyserRefs,
) {
  // 当前歌曲源变化或组件卸载时释放 Web Audio 图，避免旧流继续占用资源。
  setAudioAnalyser(null)
  refs.analyserRef.current?.disconnect()
  refs.mediaSourceRef.current?.disconnect()
  refs.silentGainRef.current?.disconnect()
  void refs.audioContextRef.current?.close()
  refs.analyserRef.current = null
  refs.mediaSourceRef.current = null
  refs.silentGainRef.current = null
  refs.audioContextRef.current = null
}

export function clearAnalyserRetry(retryRef: MutableRefObject<number | null>) {
  if (retryRef.current !== null) {
    window.clearTimeout(retryRef.current)
    retryRef.current = null
  }
}

function getAudioCaptureStream(audio: HTMLAudioElement) {
  const captureTarget = audio as AudioElementWithCaptureStream
  const captureStream = captureTarget.captureStream ?? captureTarget.mozCaptureStream

  return captureStream?.call(captureTarget) ?? null
}

function logAudioAnalyserDiagnostic(audio: HTMLAudioElement, detail: Partial<AudioAnalyserDiagnostic>) {
  const captureTarget = audio as AudioElementWithCaptureStream

  console.info(
    '[lunarchant:audio-analyser]',
    JSON.stringify({
      stage: detail.stage ?? 'unknown',
      captureStreamSupported: typeof captureTarget.captureStream === 'function',
      mozCaptureStreamSupported: typeof captureTarget.mozCaptureStream === 'function',
      readyState: audio.readyState,
      paused: audio.paused,
      currentSrcHost: getSafeUrlHost(audio.currentSrc),
      hasStream: detail.hasStream,
      streamAudioTrackCount: detail.streamAudioTrackCount,
      analyserCreated: detail.analyserCreated,
      audioContextState: detail.audioContextState,
      errorName: detail.errorName,
      errorMessage: detail.errorMessage,
    } satisfies AudioAnalyserDiagnostic),
  )
}

function getSafeUrlHost(src: string) {
  try {
    return src ? new URL(src).host : null
  } catch {
    return null
  }
}
