export interface LyricLine {
  time: number
  text: string
}

const timePattern = /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?]/g

// parseLrc 把 .lrc 文本解析成按时间排序的歌词行。
// 一行支持多个时间戳，例如 [00:10.00][00:20.00]同一句歌词。
export function parseLrc(lrcText: string): LyricLine[] {
  return lrcText
    .split(/\r?\n/)
    .flatMap((line) => {
      const matches = [...line.matchAll(timePattern)]
      const text = line.replace(timePattern, '').trim()

      if (matches.length === 0 || !text) {
        return []
      }

      return matches.map((match) => ({
        time: parseTime(match),
        text,
      }))
    })
    .sort((a, b) => a.time - b.time)
}

function parseTime(match: RegExpMatchArray) {
  const minutes = Number(match[1] ?? 0)
  const seconds = Number(match[2] ?? 0)
  const milliseconds = Number((match[3] ?? '0').padEnd(3, '0'))

  return minutes * 60 + seconds + milliseconds / 1000
}
