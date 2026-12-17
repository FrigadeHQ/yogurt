import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { dayLabel, timeOf } from '../src/shared/dates'
import { meetingLayout, meetingAt } from '../src/renderer/src/meetingLayout'
import { railBuckets } from '../src/shared/meetingRail'
import { railCard, railKey, railWindow, tickName, ticksOnScreen } from '../src/renderer/src/meetingRail'

const date = (n: number) => new Date(2026, 8, 14 - n, 10, 15).getTime()
const rows = (n: number, spacing = 1) => Array.from({ length: n }, (_, i) => ({
  id: String(i), title: 'Planning', summary: 'First line\nLater notes', at: date(i * spacing),
}))

describe('the window of meeting dates', () => {
  it('keeps short histories together, wherever the list scrolls', () => {
    const rail = railBuckets(rows(20), 1)
    expect(railWindow(rail, 0, 5)).toEqual({ size: 20, offset: 0, limit: 0 })
    expect(railWindow(rail, 15, 20)).toEqual(railWindow(rail, 0, 5))
  })

  it('centres the visible span between the two ends and follows a partial day', () => {
    const rail = railBuckets(rows(60), 1)
    expect(railWindow(rail, 0, 4)).toEqual({ size: 30, offset: 0, limit: 30 })
    expect(railWindow(rail, 25, 31).offset).toBe(13)
    expect(railWindow(rail, 25.5, 31.5).offset).toBe(13.5)
    expect(railWindow(rail, 57, 60).offset).toBe(30)
  })

  it('uses the meetings in each period to follow progress through it', () => {
    const rail = railBuckets(rows(60).flatMap(r => [r, { ...r, id: r.id + 'b' }]), 1)
    expect(rail.unit).toBe('day')
    expect(railWindow(rail, 40, 48).offset).toBe(7)
    expect(railWindow(rail, 41, 49).offset).toBe(7.5)
  })

  it('limits keyboard navigation to complete ticks in the window, including when both edges are clipped', () => {
    expect(railKey('Home', 15, 30, 5)).toBe(5)
    expect(railKey('End', 15, 30, 5)).toBe(34)
    expect(railKey('Home', 15, 30, 5.5)).toBe(6)
    expect(railKey('End', 15, 30, 5.5)).toBe(34)
    expect(railKey('ArrowUp', 6, 30, 5.5)).toBe(6)
    expect(railKey('ArrowDown', 34, 30, 5.5)).toBe(34)
  })

  it('keeps the highlighted period and travel in sync through a busy day', () => {
    const data = rows(60).flatMap(r => [r, { ...r, id: r.id + 'b' }])
    const { slots } = meetingLayout(data, 800)
    const rail = railBuckets(data, 1)
    const top = meetingAt(slots, slots[61].top)
    const bottom = meetingAt(slots, slots[67].top)
    expect(ticksOnScreen(rail, { first: top.index, last: bottom.index })).toEqual([30, 33])
    expect(railWindow(rail, top.position, bottom.position)).toEqual(railWindow(rail, 61, 67))
  })
})

describe('date previews', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(date(-35)) })
  afterEach(() => { vi.useRealTimers() })

  const meetings = (titles: string[]) => titles.map((title, i) => ({
    id: 'm' + i, title, at: date(0) - i * 60_000, summary: 'First line\nLater notes',
  }))
  const titles = ['Review', 'Planning', 'Review', 'Wrap-up', 'Check-in', 'Budget', 'Design', 'Hiring', 'Kickoff']

  it.each([1, 2, 3, 4, 9])('shows a separate title, date and time for each meeting in a history of %i', count => {
    const data = meetings(titles.slice(0, count))
    const rail = railBuckets(data, 1)
    expect(rail.buckets).toHaveLength(count)
    rail.buckets.forEach((meeting, i) => {
      const { title, at } = data[i]
      const detail = [dayLabel(at, { weekday: true }), timeOf(at)].join(' · ')
      expect(railCard(meeting, rail.unit)).toEqual({ heading: title, lines: [detail] })
      expect(tickName(meeting, rail.unit)).toBe(`${detail}, 1 meeting`)
    })
  })

  it.each([
    ['day', 'Mon, Sep 14', 30],
    ['week', 'Week of Sep 14', 95],
    ['month', 'September 2026', 170],
  ] as const)('shows the newest four titles for a %s, including repeats, and counts only the rest as more', (unit, heading, history) => {
    // Start the older history in August so only the requested meetings fall in September.
    const older = rows(history + 2, 7).slice(2)
    const bucket = (count: number) => {
      const rail = railBuckets([...meetings(titles.slice(0, count)), ...older], 1)
      expect(rail.unit).toBe(unit)
      return rail.buckets[0]
    }
    const preview = (count: number) => railCard(bucket(count), unit)
    const lines = ['Review', 'Planning', 'Review', 'Wrap-up']
    expect(preview(1)).toEqual({ heading, lines: ['Review'] })
    expect(preview(2)).toEqual({ heading, count: '2 meetings', lines: ['Review', 'Planning'] })
    expect(preview(3)).toEqual({ heading, count: '3 meetings', lines: lines.slice(0, 3) })
    expect(preview(4)).toEqual({ heading, count: '4 meetings', lines })
    expect(preview(5)).toEqual({ heading, count: '5 meetings', lines, more: '+1 more' })
    expect(preview(9)).toEqual({ heading, count: '9 meetings', lines, more: '+5 more' })
    expect(tickName(bucket(1), unit)).toBe(`${heading}, 1 meeting`)
    expect(tickName(bucket(9), unit)).toBe(`${heading}, 9 meetings`)
  })

  it('keeps default titles and gives a blank title its own line', () => {
    const day = railBuckets([...meetings(['Meeting', '  ', 'Planning']), ...rows(31).slice(1)], 1).buckets[0]
    expect(railCard(day, 'day').lines).toEqual(['Meeting', 'Untitled meeting', 'Planning'])
    const meeting = railBuckets([{ ...rows(1)[0], title: '' }], 1).buckets[0]
    expect(railCard(meeting, 'meeting').heading).toBe('Untitled meeting')
  })

  it('counts meetings across days in the same week or month', () => {
    const fullWeek = railBuckets(rows(95), 1)
    expect(railCard(fullWeek.buckets[1], fullWeek.unit)).toEqual({
      heading: 'Week of Sep 7', count: '7 meetings', lines: ['Planning', 'Planning', 'Planning', 'Planning'], more: '+3 more',
    })
    const month = railBuckets(rows(170, 7), 1)
    expect(railCard(month.buckets[0], month.unit)).toEqual({ heading: 'September 2026', count: '2 meetings', lines: ['Planning', 'Planning'] })
  })
})
