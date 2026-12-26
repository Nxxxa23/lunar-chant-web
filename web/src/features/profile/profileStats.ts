const MONTH_LABELS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export interface HeatmapDay {
  count: number
  dateKey: string
}

export const HEATMAP_COLORS = ['var(--heatmap-empty, #303744)', '#9be9a8', '#40c463', '#30a14e', '#216e39']

export function chunkWeeks(days: HeatmapDay[]) {
  const first = parseDateKey(days[0]?.dateKey)
  const offset = first ? (first.getUTCDay() + 6) % 7 : 0
  const paddedDays = [...Array.from({ length: offset }, () => ({ count: 0, dateKey: '' })), ...days]
  const weeks: HeatmapDay[][] = []

  for (let index = 0; index < paddedDays.length; index += 7) {
    weeks.push(paddedDays.slice(index, index + 7))
  }
  return weeks
}

export function buildMonthLabels(weeks: HeatmapDay[][]) {
  let previousMonth: number | null = null

  return weeks.map((week) => {
    const firstRealDay = week.find((day) => day.dateKey)
    const date = parseDateKey(firstRealDay?.dateKey)
    if (!date) return ''

    const month = date.getUTCMonth()
    if (month === previousMonth) return ''
    previousMonth = month
    return MONTH_LABELS[month]
  })
}

export function getHeatmapColor(count: number) {
  if (count <= 0) return HEATMAP_COLORS[0]
  if (count === 1) return HEATMAP_COLORS[1]
  if (count === 2) return HEATMAP_COLORS[2]
  if (count <= 4) return HEATMAP_COLORS[3]
  return HEATMAP_COLORS[4]
}

function parseDateKey(dateKey?: string) {
  if (!dateKey) return null
  const date = new Date(`${dateKey}T00:00:00Z`)
  return Number.isNaN(date.getTime()) ? null : date
}

export function formatListeningDuration(totalSeconds: number) {
  const safeSeconds = Math.max(0, Math.floor(totalSeconds))
  const hours = Math.floor(safeSeconds / 3600)
  const minutes = Math.floor((safeSeconds % 3600) / 60)

  if (safeSeconds < 60) return String(safeSeconds) + ' 秒'
  if (hours > 0) return `${hours} 小时 ${minutes} 分钟`
  return `${minutes} 分钟`
}

export function formatPlayedAt(playedAt: string) {
  const date = new Date(playedAt)
  if (Number.isNaN(date.getTime())) return '刚刚'

  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  const hours = String(date.getHours()).padStart(2, '0')
  const minutes = String(date.getMinutes()).padStart(2, '0')
  return `${month}-${day} ${hours}:${minutes}`
}
