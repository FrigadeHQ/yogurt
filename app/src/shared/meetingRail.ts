/** The list in card order, including meetings whose cards have not loaded yet. */
export type RailRow = { id: string; at: number; title: string; summary: string }
export type RailUnit = 'meeting' | 'day' | 'week' | 'month'
/** first and id locate the newest meeting in the full list. */
export type RailBucket = { first: number; start: number; newest: number; id: string; titles: string[]; count: number }
export type MeetingRail = { unit: RailUnit; buckets: RailBucket[]; oldest: number | null }

export const RAIL_TITLE_LIMIT = 4

/** Start each week on the first day used in the region, defaulting to Monday. */
export function weekStartsOn(locale: string | undefined): number {
  try {
    const info = new Intl.Locale(locale ?? new Intl.DateTimeFormat().resolvedOptions().locale) as Intl.Locale & { getWeekInfo?: () => { firstDay: number }; weekInfo?: { firstDay: number } }
    return (info.getWeekInfo?.().firstDay ?? info.weekInfo?.firstDay ?? 1) % 7
  } catch { return 1 }
}

/** Local calendar boundaries stay at midnight across daylight saving changes. */
export function periodStart(at: number, unit: RailUnit, weekStart = 1): number {
  if (unit === 'meeting') return at
  const d = new Date(at)
  if (unit === 'month') return new Date(d.getFullYear(), d.getMonth(), 1).getTime()
  if (unit === 'day') return d.setHours(0, 0, 0, 0)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() - weekStart + 7) % 7)).getTime()
}

/** Stop as soon as this unit has too many populated periods. A week may span two months, so always group the original rows. */
function group(rows: RailRow[], unit: RailUnit, weekStart: number, limit = Infinity): RailBucket[] {
  const buckets: RailBucket[] = []
  for (let first = 0; first < rows.length; first++) {
    const { id, at, title } = rows[first]
    const last = buckets.at(-1)
    if (unit !== 'meeting' && last && at >= last.start) {
      if (last.titles.length < RAIL_TITLE_LIMIT) last.titles.push(title)
      last.count++
    } else {
      buckets.push({ first, start: periodStart(at, unit, weekStart), newest: at, id, titles: [title], count: 1 })
      if (buckets.length > limit) break
    }
  }
  return buckets
}

/** Group busy histories by date. Leave a buffer so a single edit cannot keep changing the scale. */
export function railBuckets(rows: RailRow[], weekStart: number, previous?: RailUnit): MeetingRail {
  const oldest = rows.at(-1)?.at ?? null
  const meetingLimit = previous && previous !== 'meeting' ? 28 : 30
  if (rows.length <= meetingLimit) return { unit: 'meeting', buckets: group(rows, 'meeting', weekStart), oldest }
  const dayLimit = previous === 'week' || previous === 'month' ? 85 : 90
  const days = group(rows, 'day', weekStart, dayLimit)
  if (days.length <= dayLimit) return { unit: 'day', buckets: days, oldest }
  const weekLimit = previous === 'month' ? 140 : 150
  const weeks = group(rows, 'week', weekStart, weekLimit)
  if (weeks.length <= weekLimit) return { unit: 'week', buckets: weeks, oldest }
  return { unit: 'month', buckets: group(rows, 'month', weekStart), oldest }
}

/** Mark a boundary at the first visible date of a period, even when meetings skip whole days or months. */
export function railStart(bucket: RailBucket, previous: RailBucket | undefined, unit: RailUnit, weekStart: number) {
  const { newest } = bucket
  if (unit === 'month') {
    return !previous || new Date(previous.newest).getFullYear() !== new Date(newest).getFullYear() ? 'year' : undefined
  }
  if (!previous || newest < periodStart(previous.newest, 'month')) return 'month'
  if (unit === 'day' && newest < periodStart(previous.newest, 'week', weekStart)) return 'week'
  if (unit === 'meeting' && newest < periodStart(previous.newest, 'day')) return 'day'
}
