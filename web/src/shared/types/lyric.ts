export interface LyricWord {
  text: string
  start: number
  end: number
}

export interface TimedLyricLine {
  time: number
  text: string
  duration?: number
  romanization?: string
  translation?: string
  words?: LyricWord[]
}

export type KugouLyricsResult =
  | {
      kind: 'krc'
      raw: string
      lines: TimedLyricLine[]
    }
  | {
      kind: 'lrc'
      raw: string
    }
