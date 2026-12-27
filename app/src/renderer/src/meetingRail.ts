import { dayLabel, daysAgo, timeOf } from '../../shared/dates'
import { language, t } from '../../shared/i18n'
import { weekStartsOn, type MeetingRail, type RailBucket, type RailUnit } from '../../shared/meetingRail'

/** Date rail fade and idle times in milliseconds. */
export const RAIL_TIMING = { fadeIn: 140, hold: 1500, fadeOut: 350 } as const
export const RAIL_CARD_MS = 120

/** Start the idle delay after the last scroll or when the last interaction ends. */
export function railActivity(show: (visible: boolean) => void) {
  type Reason = 'pointer' | 'focus' | 'drag' | 'preview'
  const active = new Set<Reason>()
  let idle: ReturnType<typeof setTimeout> | undefined
  const reveal = () => {
    clearTimeout(idle)
    show(true)
    if (!active.size) idle = setTimeout(() => show(false), RAIL_TIMING.hold)
  }
  return {
    scroll: reveal,
    hold(reason: Reason, on: boolean) {
      if (active.has(reason) === on) return
      if (on) active.add(reason)
      else active.delete(reason)
      reveal()
    },
    dispose() { clearTimeout(idle); active.clear(); show(false) },
  }
}

/** A list comes back at the place it was left before the rail can listen. The scroll event that reports that place is not movement. */
export function railMovement(top: number) {
  return (next: number) => next !== top && (top = next, true)
}

/** Like search, follow the device's regional week even if the person chose a different language for the app. */
export function railWeekStart(lang: string, locale = globalThis.window?.yogurt?.region): number {
  return weekStartsOn(locale || lang)
}

/** Show the rail past three screens or one calendar month, if there is another period to jump to. */
export function railVisible({ rail, listHeight, screen }: { rail: MeetingRail; listHeight: number; screen: number }): boolean {
  if (rail.buckets.length < 2 || rail.oldest == null) return false
  if (screen > 0 && listHeight > 3 * screen) return true
  // Count from the oldest meeting itself. Clamp dates such as January 31 to the end of the next month.
  const first = new Date(rail.oldest)
  const lastDay = new Date(first.getFullYear(), first.getMonth() + 2, 0).getDate()
  return rail.buckets[0].newest > first.setMonth(first.getMonth() + 1, Math.min(first.getDate(), lastDay))
}

/** Count against the busiest period in the history so a date keeps its length while scrolling. */
export function tickStep(count: number, most: number): 1 | 2 | 3 | 4 {
  if (count === 1) return 1
  return Math.max(1, Math.min(4, Math.ceil(4 * count / Math.max(1, most)))) as 1 | 2 | 3 | 4
}

export const WINDOW_TICKS = 30
export const TICK_PITCH = 9

/** The read and the list use the same order, including meetings with identical timestamps. */
function tickAt({ buckets }: MeetingRail, row: number) {
  const i = buckets.findIndex(bucket => row < bucket.first + bucket.count)
  return i < 0 ? buckets.length - 1 : i
}

export function ticksOnScreen(rail: MeetingRail, rows?: { first: number; last: number }): [number, number] | undefined {
  if (!rows || !rail.buckets.length) return undefined
  return [tickAt(rail, rows.first), tickAt(rail, rows.last)]
}

/** Fractional rows at the pane edges give continuous travel, even through a busy week.
 * At either end the track stops and the bright group travels to the edge instead. */
export function railWindow(rail: MeetingRail, top: number, bottom: number) {
  const size = Math.min(WINDOW_TICKS, rail.buckets.length)
  const limit = rail.buckets.length - size
  const position = (row: number) => {
    const i = tickAt(rail, row)
    const { first, count } = rail.buckets[i]
    return i + Math.min(1, Math.max(0, (row - first) / count))
  }
  const offset = limit ? Math.min(limit, Math.max(0, (position(top) + position(bottom) - size) / 2)) : 0
  return { size, limit, offset }
}

/** Partly clipped ticks at either end stay out of the keyboard sequence. */
export function fullTicks(offset: number, size: number) {
  return { start: Math.ceil(offset), end: Math.floor(offset + size) - 1 }
}

/** Arrows, Home and End stay within the current window. Only scrolling changes that window. */
export function railKey(key: string, index: number, size: number, offset = 0): number | 'leave' | undefined {
  const { start, end } = fullTicks(offset, size)
  if (key === 'Escape') return 'leave'
  if (key === 'ArrowDown') return Math.min(end, index + 1)
  if (key === 'ArrowUp') return Math.max(start, index - 1)
  if (key === 'Home') return start
  if (key === 'End') return end
  return undefined
}

/** Date for one tick, in the interface language. */
export function periodLabel(start: number, unit: RailUnit, now = Date.now()): string {
  if (unit === 'month') return monthLabel(start)
  if (unit === 'day' || unit === 'meeting') {
    const label = dayLabel(start, { weekday: true })
    const age = daysAgo(start, now)
    if (age < -1 || age >= 7) return label
    return [label, new Date(start).toLocaleDateString(language(), { month: 'short', day: 'numeric' })].join(' ')
  }
  const date = new Date(start)
  const sameYear = date.getFullYear() === new Date(now).getFullYear()
  return t('Week of {date}', { date: date.toLocaleDateString(language(), { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) }) })
}
export const monthLabel = (at: number) => new Date(at).toLocaleDateString(language(), { month: 'long', year: 'numeric' })

function tickDate(bucket: RailBucket, unit: RailUnit) {
  const date = periodLabel(bucket.start, unit)
  return unit === 'meeting' ? [date, timeOf(bucket.newest)].join(' · ') : date
}

export function railCard(bucket: RailBucket, unit: RailUnit) {
  const date = tickDate(bucket, unit)
  const lines = bucket.titles.map(title => title.trim() || t('Untitled meeting'))
  if (unit === 'meeting') return { heading: lines[0], lines: [date] }
  const count = bucket.count > 1 ? t('{count} meetings', { count: bucket.count }) : undefined
  const remaining = bucket.count - lines.length
  const more = remaining > 0 ? t('+{count} more', { count: remaining }) : undefined
  return { heading: date, count, lines, more }
}

export function tickName(bucket: RailBucket, unit: RailUnit): string {
  const parts = [tickDate(bucket, unit), t('{count} meetings', { count: bucket.count })]
  return new Intl.ListFormat(language(), { style: 'short', type: 'unit' }).format(parts)
}
