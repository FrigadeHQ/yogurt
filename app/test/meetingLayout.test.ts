import { describe, expect, it } from 'vitest'
import { meetingAt, meetingLayout, meetingSpan, readingPosition, resumeReading, type MeetingSpan } from '../src/renderer/src/meetingLayout'

const wide = 960
const meeting = (id: string, daysAgo = 0, summary = '') => ({
  id, at: new Date(2026, 8, 15 - daysAgo, 10).getTime(), title: 'Planning', summary,
})

describe('the scrollable meeting history', () => {
  it('keeps the whole history in range through repeated sweeps and direct jumps in either direction', () => {
    const rows = Array.from({ length: 3000 }, (_, i) =>
      meeting(String(3000 - i).padStart(4, '0'), Math.floor(i / 3) + 14 * Math.floor(i / 37), i % 4 ? 'Summary' : ''))
    const layout = meetingLayout(rows, wide)
    const { slots, height } = layout
    const screen = slots[10].bottom
    const end = height - screen
    const sweep = Array.from({ length: Math.ceil(end / screen) }, (_, i) => i * screen)
    sweep.push(end)
    let current: MeetingSpan | undefined
    for (const top of [...sweep, ...sweep.slice().reverse(), end, 0, end / 2, end, 0]) {
      current = meetingSpan(slots, top, screen, current)
      const { start, end: stop } = current
      expect(start === 0 ? 0 : slots[start - 1].bottom).toBeLessThanOrEqual(Math.max(0, top - screen / 2))
      expect(slots[stop - 1].bottom).toBeGreaterThanOrEqual(Math.min(height, top + screen * 1.5))
      expect(stop - start).toBeLessThan(rows.length)
      expect(layout.height).toBe(height)
      expect(slots.at(-1)!.bottom).toBe(height)
      const saved = readingPosition(slots, top)
      expect(resumeReading(layout, saved)).toBe(top)
    }
    expect(slots.map(slot => slot.id)).toEqual(rows.map(row => row.id))
  })

  it('reuses a buffered window within a busy day without adding a second heading', () => {
    const rows = Array.from({ length: 200 }, (_, i) => meeting(String(999 - i)))
    const { slots } = meetingLayout(rows, wide)
    const screen = slots[8].bottom - slots[0].top
    const top = slots[100].top
    const span = meetingSpan(slots, top, screen)
    expect(span.start).toBeGreaterThan(0)
    expect(span.end).toBeLessThan(slots.length)
    expect(meetingSpan(slots, top + screen / 4, screen, span)).toBe(span)
    expect(slots[span.start].heading).toBe(slots[0].heading)
    expect(slots[span.start].top).toBe(slots[span.start - 1].bottom)
    const row = slots[100]
    expect(meetingAt(slots, (row.top + row.bottom) / 2)).toEqual({ index: 100, position: 100.5, inGap: false })
  })

  it('assigns the intervening space to the following day and clamps both ends', () => {
    const { slots, height } = meetingLayout([meeting('c'), meeting('b'), meeting('a', 21)], wide)
    expect(meetingAt(slots, -height)).toEqual({ index: 0, position: 0, inGap: true })
    expect(meetingAt(slots, slots[0].bottom).index).toBe(1)
    expect(meetingAt(slots, slots[1].bottom)).toEqual({ index: 2, position: 2, inGap: true })
    expect(meetingAt(slots, slots[2].heading)).toMatchObject({ index: 2, inGap: true })
    expect(meetingAt(slots, height * 2)).toEqual({ index: 2, position: 3, inGap: false })
  })

  it('discards an out-of-date window when the list shrinks or empties', () => {
    const old = { start: 50, end: 100 }
    const one = meetingLayout([meeting('a')], wide)
    expect(meetingSpan(one.slots, 0, one.height, old)).toEqual({ start: 0, end: 1 })
    const empty = meetingLayout([], wide)
    expect(empty.height).toBe(0)
    expect(meetingSpan(empty.slots, 0, one.height, old)).toEqual({ start: 0, end: 0 })
    expect(resumeReading(empty, readingPosition(one.slots, 0))).toBe(0)
  })
})

describe('returning to a meeting', () => {
  const rows = [meeting('d'), meeting('c', 1), meeting('b', 1), meeting('a', 1), meeting('z', 2)]
  const { slots } = meetingLayout(rows, wide)
  const saved = readingPosition(slots, (slots[2].top + slots[2].bottom) / 2)

  it('keeps the same meeting and offset through resizes, inserts and changes above it', () => {
    const changed = [meeting('e', -1), meeting('d', 0, 'Summary'), ...rows.slice(1)]
    for (const width of [wide, wide / 2, wide / 3]) {
      for (const list of [rows, changed, rows.slice(1)]) {
        const next = meetingLayout(list, width)
        expect(readingPosition(next.slots, resumeReading(next, saved))).toEqual(saved)
      }
    }
  })

  it('keeps the same meeting when a resize removes a line or an insertion takes its heading', () => {
    const stacked = meetingLayout(rows, 300).slots
    const wideList = meetingLayout(rows, wide)
    const inside = readingPosition(stacked, stacked[2].bottom - 1)
    expect(readingPosition(slots, resumeReading(wideList, inside)).id).toBe(inside.id)
    const heading = readingPosition(slots, slots[1].heading)
    const updated = meetingLayout([rows[0], meeting('e', 1), ...rows.slice(1)], wide)
    expect(readingPosition(updated.slots, resumeReading(updated, heading)).id).toBe(heading.id)
  })

  it('resumes at the next meeting in list order after deletion, even with equal times', () => {
    for (const [removed, expected] of [[['b'], 'a'], [['b', 'a'], 'z'], [['b', 'a', 'z'], 'c']] as const) {
      const next = meetingLayout(rows.filter(row => !removed.some(id => id === row.id)), wide)
      const resumed = readingPosition(next.slots, resumeReading(next, saved))
      expect(resumed).toMatchObject({ id: expected, offset: saved.offset })
    }
  })
})
