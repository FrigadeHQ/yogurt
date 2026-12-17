import type { RailRow } from '../../shared/meetingRail'

// The day label, underline and space before the first row.
export const DAY_HEADING = 30

export type MeetingSlot = RailRow & {
  startedAt: number
  day: string
  heading: number
  top: number
  bottom: number
}
export type MeetingLayout = {
  slots: MeetingSlot[]
  positions: Map<string, number>
  height: number
}

/** Reserve space for every local day and its meetings, including those whose details
 * have yet to arrive. The short preview determines the line count for the whole read. */
export function meetingLayout(rows: RailRow[], width: number): MeetingLayout {
  const stacked = width < 360
  const compact = width < 500
  const gap = compact ? 17 : 20
  // Narrow panes put attendees below the title, then move the time above both.
  const tall = stacked ? 99 : compact ? 76 : 60
  const short = stacked ? 78 : compact ? 57 : 44
  const positions = new Map<string, number>()
  let height = 0, heading = 0, previous: string | undefined
  const slots = rows.map((row, i) => {
    const day = new Date(row.at).toDateString()
    if (day !== previous) {
      previous = day
      heading = height + gap
      height = heading + DAY_HEADING
    }
    const top = height
    height += row.summary ? tall : short
    positions.set(row.id, i)
    return { ...row, startedAt: row.at, day, heading, top, bottom: height }
  })
  return { slots, positions, height }
}

/** Include each day heading in the travel to its first row. */
export function meetingAt(slots: MeetingSlot[], y: number) {
  let low = 0, high = slots.length - 1
  while (low < high) {
    const mid = (low + high) >> 1
    if (slots[mid].bottom > y) high = mid
    else low = mid + 1
  }
  const slot = slots[low]
  const start = low ? slots[low - 1].bottom : slot.heading
  const fraction = Math.max(0, Math.min(1, (y - start) / (slot.bottom - start)))
  return { index: low, position: low + fraction, inGap: y <= slot.top }
}

export type MeetingSpan = { start: number; end: number }

/** Reuse a strip until a pane edge approaches its buffer. Thumb drags can skip
 * directly to any strip, without mounting the intervening rows. */
export function meetingSpan(slots: MeetingSlot[], top: number, screen: number, current?: MeetingSpan): MeetingSpan {
  if (!slots.length) return { start: 0, end: 0 }
  const first = meetingAt(slots, top - screen * .5).index
  const end = meetingAt(slots, top + screen * 1.5).index + 1
  if (current && first >= current.start && end <= current.end && current.end <= slots.length) return current
  const buffer = Math.max(6, Math.ceil(screen / 100))
  return { start: Math.max(0, first - buffer), end: Math.min(slots.length, end + buffer) }
}

export type ReadingPosition = { id: string; at: number; offset: number }

export function readingPosition(slots: MeetingSlot[], y: number): ReadingPosition {
  const { id, at, top } = slots[meetingAt(slots, y).index]
  return { id, at, offset: top - y }
}

/** Follow the same meeting through inserts and resizing. If it was removed,
 * resume at the next meeting in display order, breaking time ties by ID. */
export function resumeReading({ slots, positions }: MeetingLayout, saved: ReadingPosition) {
  const index = positions.get(saved.id) ?? slots.findIndex(s => s.at < saved.at || (s.at === saved.at && s.id < saved.id))
  const i = index < 0 ? slots.length - 1 : index
  const row = slots[i]
  if (!row) return 0
  // A resize can shorten a row. A new meeting on its day can take its heading.
  const start = i ? slots[i - 1].bottom : 0
  return Math.max(start, Math.min(row.bottom - 1, row.top - saved.offset))
}
