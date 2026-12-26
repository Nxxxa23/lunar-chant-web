import { lyric } from 'qqmusic-api-enhanced'
import type { TimedLyricLine, Track } from '@/shared/contracts'
import { parseQqLrcText, getQqLyrics } from './qqMusicService'
import { toViewTrack } from '@/shared/lib/trackContract'
import { invalidQqResponse, qqCall } from './qqSdk'
import { isRejectedPlatformCredential, reportPlatformFailure } from './request'

function decodeText(text: string) {
  return text.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
}

function parseLines(raw: string): TimedLyricLine[] {
  const content = (raw.match(/LyricContent="([\s\S]*?)"\s*\/?\s*>/)?.[1] ?? raw).replace(/&#(?:10|xA);/gi, '\n')
  const lines: TimedLyricLine[] = []
  for (const row of content.split(/\r?\n/)) {
    const header = /^\s*\[(\d+),(\d+)\](.*)$/.exec(row)
    if (!header) continue
    const time = Number(header[1]) / 1000
    const duration = Number(header[2]) / 1000
    const words: NonNullable<TimedLyricLine['words']> = []
    let last = 0
    for (const mark of header[3].matchAll(/\((\d+),(\d+)(?:,\d+)?\)/g)) {
      const start = Number(mark[1]) / 1000
      const text = decodeText(header[3].slice(last, mark.index))
      if (text) words.push({ text, start, end: start + Number(mark[2]) / 1000 })
      last = mark.index + mark[0].length
    }
    const text = (words.map(word => word.text).join('') + decodeText(header[3].slice(last))).trim()
    if (text) lines.push({ text, time, duration, ...(words.length ? { words } : {}) })
  }
  return lines.length ? lines.sort((a, b) => a.time - b.time) : parseQqLrcText(content)
}

export function parseQqLyrics(raw: string, trans = '', roma = '') {
  const lines = parseLines(raw)
  for (const [key, source] of [['translation', trans], ['romanization', roma]] as const) {
    const assist = parseLines(source)
    let index = 0
    for (const line of lines) {
      const distance = (n: number) => Math.abs(assist[n].time - line.time)
      while (index + 1 < assist.length && distance(index + 1) < distance(index)) index++
      if (index < assist.length && distance(index) <= 0.35 && !/^\/{2,}$/.test(assist[index].text)) {
        line[key] = assist[index++].text
      }
    }
  }
  return lines
}

export async function sdkLyrics(track: Track, cookie: string) {
  try {
    const result = await qqCall('qq-lyrics', () => lyric({
      id: track.providerTrackKey, cookie, qrc: true, trans: true, roma: true,
    }))
    if (![0, 200].includes(result.code)) throw invalidQqResponse('qq-lyrics', result.code)
    const lines = parseQqLyrics(result.lyric, result.trans, result.roma)
    if (lines.length) return { lines }
  } catch (error) {
    if (isRejectedPlatformCredential(error) || (error instanceof Error && error.name === 'AbortError')) throw error
    reportPlatformFailure('qq-lyrics', error)
  }
  const fallback = await getQqLyrics(toViewTrack(track), cookie)
  return { lines: fallback?.kind === 'krc' ? fallback.lines : [] }
}
