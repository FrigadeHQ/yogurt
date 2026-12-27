import { afterEach, describe, expect, it, vi } from 'vitest'
import { openStore } from '../src/main/store'
import { meetingCursor } from '../src/renderer/src/paging'
import { periodStart, railBuckets, railStart, weekStartsOn, type RailUnit } from '../src/shared/meetingRail'
import { periodLabel, railKey, railVisible, railWeekStart, tickName, ticksOnScreen, tickStep } from '../src/renderer/src/meetingRail'
import { landOnHeading, railTravel, resolveMeetingDate } from '../src/renderer/src/meetingDateJump'

const at = (year: number, month: number, day: number, hour = 10) => new Date(year, month - 1, day, hour).getTime()
const row = (time: number, id = String(time)) => ({ at: time, id, title: `Planning ${id}`, summary: `Summary ${id}` })
const weekly = (count: number) => Array.from({ length: count }, (_, n) => row(at(2026, 12, 10 - 7 * n)))
const daily = (count: number) => Array.from({ length: count }, (_, n) => row(at(2026, 12, 14 - n)))
const base = { endedAt: null, eventId: null, app: null, attendees: [], state: 'done' as const }

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

describe('rail periods', () => {
  it.each([
    ['meeting', 'day', 30, 28],
    ['day', 'week', 90, 85],
    ['week', 'month', 150, 140],
  ] as const)('grows from %s to %s and waits to switch back after a deletion', (fine, coarse, upper, lower) => {
    const unit = (n: number, previous?: RailUnit) => railBuckets(weekly(n), 1, previous).unit
    expect(unit(upper)).toBe(fine)
    expect(unit(upper + 1, fine)).toBe(coarse)
    expect(unit(upper, coarse)).toBe(coarse)
    expect(unit(lower + 1, coarse)).toBe(coarse)
    expect(unit(lower, coarse)).toBe(fine)
  })
  it('keeps meetings with the same time distinct and in list order', () => {
    const time = at(2026, 12, 10)
    const rows = [row(time, 'b'), row(time, 'a')]
    const rail = railBuckets(rows, 1)
    expect(rail.buckets.map(b => [b.id, b.first, b.count])).toEqual([['b', 0, 1], ['a', 1, 1]])
    expect(ticksOnScreen(rail, { first: 1, last: 1 })).toEqual([1, 1])
  })
  it('counts populated days only and keeps the first four titles and row index across gaps', () => {
    const rows = Array.from({ length: 98 }, (_, n) => row(at(2026, 12, 10) - n))
    const earlier = row(at(2026, 10, 1))
    const rail = railBuckets([...rows, earlier], 1)
    expect(rail).toEqual({ unit: 'day', oldest: earlier.at, buckets: [
      { first: 0, start: at(2026, 12, 10, 0), newest: rows[0].at, count: 98, id: rows[0].id, titles: rows.slice(0, 4).map(r => r.title) },
      { first: 98, start: at(2026, 10, 1, 0), newest: earlier.at, count: 1, id: earlier.id, titles: [earlier.title] },
    ] })
  })
  it('counts populated weeks only and keeps the newest meeting across a two week gap', () => {
    const rows = daily(114)
    rows.splice(15, 14)
    const rail = railBuckets(rows, 1)
    expect(rail.unit).toBe('week')
    expect(rail.buckets.slice(1, 4).map(b => [b.start, b.first, b.count, b.newest])).toEqual([
      [at(2026, 12, 7, 0), 1, 7, at(2026, 12, 13)],
      [at(2026, 11, 30, 0), 8, 7, at(2026, 12, 6)],
      [at(2026, 11, 9, 0), 15, 7, at(2026, 11, 15)],
    ])
  })
  it('splits a week between calendar months and keeps the full history across multiple years', () => {
    const rows = weekly(151)
    const newest = row(at(2026, 11, 30))
    rows.splice(2, 0, newest)
    const rail = railBuckets(rows, 1)
    expect(rail.unit).toBe('month')
    expect(rail.buckets[0].count).toBe(2)
    expect(rail.buckets[1]).toEqual({
      first: 2, start: at(2026, 11, 1, 0), newest: newest.at, count: 5, id: newest.id, titles: rows.slice(2, 6).map(r => r.title),
    })
    expect(rail.buckets.reduce((sum, b) => sum + b.count, 0)).toBe(rows.length)
    expect(rail.oldest).toBe(rows.at(-1)!.at)
  })
  it('starts the week on the day the locale does', () => {
    expect(weekStartsOn('en-US')).toBe(0)
    expect(weekStartsOn('en-GB')).toBe(1)
    expect(weekStartsOn('de')).toBe(1)
    expect(weekStartsOn('ar-EG')).toBe(6)
    expect(weekStartsOn('not a locale')).toBe(1)
    const sunday = at(2026, 12, 13)
    expect(periodStart(sunday, 'week', 1)).toBe(at(2026, 12, 7, 0))
    expect(periodStart(sunday, 'week', 0)).toBe(at(2026, 12, 13, 0))
    expect(periodStart(sunday, 'week', 6)).toBe(at(2026, 12, 12, 0))
    // A Sunday and the Monday after share a week only where weeks start on Sunday.
    const rows = daily(91)
    expect(railBuckets(rows, 0).buckets[0].count).toBe(2)
    expect(railBuckets(rows, 1).buckets[0].count).toBe(1)
  })
  it('follows the system region even with a different interface language', () => {
    expect(railWeekStart('en', 'en-GB')).toBe(1)
    expect(railWeekStart('de', 'en-US')).toBe(0)
    expect(railWeekStart('de', '')).toBe(1)
  })
  it('marks boundaries using the newest days, including skipped periods', () => {
    const mark = (newer: number, older: number, unit: RailUnit) => {
      const [previous, bucket] = railBuckets([row(newer), row(older)], 1).buckets
      return railStart(bucket, previous, unit, 1)
    }
    const monday = at(2026, 12, 14)
    expect(mark(monday, monday - 1, 'meeting')).toBeUndefined()
    expect(mark(monday, at(2026, 12, 11), 'meeting')).toBe('day')
    expect(mark(monday, at(2026, 12, 11), 'day')).toBe('week')
    expect(mark(at(2026, 12, 15), monday, 'day')).toBeUndefined()
    for (const unit of ['meeting', 'day', 'week'] as const) expect(mark(monday, at(2026, 10, 30), unit)).toBe('month')
    expect(mark(monday, at(2026, 11, 30), 'month')).toBeUndefined()
    expect(mark(at(2026, 1, 9), at(2025, 11, 1), 'month')).toBe('year')
  })
})

describe('rail read', () => {
  it('returns each title with a short excerpt for the list, excluding personal notes', () => {
    const store = openStore(':memory:')
    try {
      const [a, b, c, d] = [4, 3, 2, 1].map(n => store.createMeeting({ ...base, title: `Review ${n}`, startedAt: at(2026, 12, n) }))
      store.setNotes(a.id, { enhanced: 'Do not show this line' })
      store.setGist(a.id, 'A short line')
      store.setNotes(b.id, { enhanced: '## Planning\n\n- Review **launch** dates\n- Draft invitations' })
      store.setNotes(c.id, { mine: 'Personal reminder' })
      store.setNotes(d.id, { enhanced: 'a'.repeat(500) })
      expect(store.meetingRail()).toEqual([
        { id: a.id, at: a.startedAt, title: a.title, summary: 'A short line' },
        { id: b.id, at: b.startedAt, title: b.title, summary: 'Review launch dates' },
        { id: c.id, at: c.startedAt, title: c.title, summary: '' },
        { id: d.id, at: d.startedAt, title: d.title, summary: 'a'.repeat(160) },
      ])
    } finally { store.close() }
  })
  it('covers the whole list in card order, ignores trash and pages to the linked day of a far meeting', () => {
    const store = openStore(':memory:')
    try {
      const recent = at(2026, 12, 10)
      for (let n = 0; n < 80; n++) store.createMeeting({ ...base, title: `Planning ${n}`, startedAt: recent })
      const target = at(2026, 9, 18), oldest = at(2026, 9, 16)
      store.createMeeting({ ...base, title: 'Moved', startedAt: recent, eventId: 'event', eventStartedAt: target })
      store.createMeeting({ ...base, title: 'Research', startedAt: oldest })
      const gone = store.createMeeting({ ...base, title: 'Gone', startedAt: at(2026, 6, 8) })
      store.trashMeeting(gone.id)

      const cards = store.meetingCards({ limit: 40 })
      const rows = store.meetingRail()
      expect(rows).toHaveLength(82)
      expect(rows.slice(0, 40).map(r => r.id)).toEqual(cards.map(c => c.id))
      const sameTime = rows[79]
      expect(resolveMeetingDate(sameTime.at, cards, true, recent, sameTime.id)).toEqual({ kind: 'page' })
      const rail = railBuckets(rows, 1)
      expect(rail.buckets.map(b => [b.newest, b.count])).toEqual([[recent, 80], [target, 1], [oldest, 1]])
      expect(rail.buckets.map(b => b.titles)).toEqual([cards.slice(0, 4).map(c => c.title), ['Moved'], ['Research']])
      const destination = rail.buckets[1].newest
      for (let page = 1; page <= 2; page++) {
        expect(resolveMeetingDate(destination, cards, true, recent)).toEqual({ kind: 'page' })
        cards.push(...store.meetingCards({ limit: 40, before: meetingCursor(cards.at(-1)!) }))
      }
      expect(resolveMeetingDate(destination, cards, false, recent)).toEqual({ kind: 'day', key: new Date(target).toDateString() })
    } finally { store.close() }
  })
})

describe('rail and the list', () => {
  it('lights only the periods that contain visible meetings, including a partial first and last period', () => {
    const rail = railBuckets(daily(100), 1)
    expect(ticksOnScreen(rail, { first: 0, last: 0 })).toEqual([0, 0])
    expect(ticksOnScreen(rail, { first: 1, last: 7 })).toEqual([1, 1])
    expect(ticksOnScreen(rail, { first: 6, last: 15 })).toEqual([1, 3])
    expect(ticksOnScreen(rail, undefined)).toBeUndefined()
    expect(ticksOnScreen(railBuckets(weekly(160), 1), { first: 1, last: 3 })).toEqual([0, 1])
  })
  it('shows only with more than one period and over a month or three screens of meetings', () => {
    const shown = (count: number, screens: number) => railVisible({ rail: railBuckets(weekly(count), 1), listHeight: screens, screen: 1 })
    expect(shown(0, 4)).toBe(false)
    expect(shown(1, 4)).toBe(false)
    expect(shown(3, 3)).toBe(false)
    expect(shown(3, 4)).toBe(true)
    expect(shown(6, 1)).toBe(true)
  })
  it('measures a calendar month from the first meeting even in a short month or a partial week', () => {
    const shown = (oldest: number, newest: number) => railVisible({
      rail: railBuckets([row(newest), row(oldest)], 1), listHeight: 1, screen: 1,
    })
    expect(shown(at(2026, 1, 31), at(2026, 2, 28))).toBe(false)
    expect(shown(at(2026, 1, 31), at(2026, 3, 1))).toBe(true)
    expect(shown(at(2026, 2, 1), at(2026, 3, 1))).toBe(false)
    expect(shown(at(2026, 2, 1), at(2026, 3, 2))).toBe(true)
  })
  it('uses the full height for a busy month regardless of how many cards have loaded', () => {
    const rail = railBuckets(weekly(4).flatMap(meeting => Array.from({ length: 20 }, (_, i) => row(meeting.at - i))), 1)
    expect(railVisible({ rail, listHeight: 4, screen: 1 })).toBe(true)
    expect(railVisible({ rail, listHeight: 2, screen: 1 })).toBe(false)
  })
  it('draws busier periods longer, in four steps', () => {
    expect([1, 3, 4, 6, 7, 9, 12].map(count => tickStep(count, 12))).toEqual([1, 1, 2, 2, 3, 3, 4])
    expect(tickStep(1, 1)).toBe(1)
    expect(tickStep(1, 2)).toBe(1)
    expect(tickStep(2, 2)).toBe(4)
  })
  it('moves along the ticks with the arrow keys, stops at the ends, and leaves on Escape', () => {
    expect(railKey('ArrowDown', 0, 5)).toBe(1)
    expect(railKey('ArrowDown', 4, 5)).toBe(4)
    expect(railKey('ArrowUp', 3, 5)).toBe(2)
    expect(railKey('ArrowUp', 0, 5)).toBe(0)
    expect(railKey('Home', 3, 5)).toBe(0)
    expect(railKey('End', 1, 5)).toBe(4)
    expect(railKey('Escape', 2, 5)).toBe('leave')
    expect(railKey('Enter', 2, 5)).toBeUndefined()
    expect(railKey('Tab', 2, 5)).toBeUndefined()
  })
  it('names a tick by its period and count', () => {
    const now = at(2026, 12, 15)
    expect(periodLabel(at(2026, 9, 14, 0), 'week', now)).toBe('Week of Sep 14')
    expect(periodLabel(at(2025, 9, 15, 0), 'week', now)).toBe('Week of Sep 15, 2025')
    expect(periodLabel(at(2026, 9, 1, 0), 'month', now)).toBe('September 2026')
    vi.useFakeTimers(); vi.setSystemTime(now)
    const bucket = { start: at(2026, 9, 14, 0), newest: at(2026, 9, 18), first: 0, id: 'a', titles: ['Planning'] }
    expect(tickName({ ...bucket, count: 11 }, 'week')).toBe('Week of Sep 14, 11 meetings')
    expect(tickName({ ...bucket, count: 1 }, 'week')).toBe('Week of Sep 14, 1 meeting')
  })
})

describe('rail jump', () => {
  it('travels to a period within two screens and arrives at once beyond that, or with reduced motion', () => {
    expect(railTravel(1400, 700, false)).toBe('glide')
    expect(railTravel(-1400, 700, false)).toBe('glide')
    expect(railTravel(1401, 700, false)).toBe('instant')
    expect(railTravel(-9000, 700, false)).toBe('instant')
    expect(railTravel(300, 700, true)).toBe('instant')
  })
  it('focuses and marks the far day immediately, and releases the mark when another jump takes over', () => {
    vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) })
    vi.stubGlobal('requestAnimationFrame', vi.fn())
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
    const root = Object.assign(new EventTarget(), { scrollTop: 0, clientHeight: 1, dataset: {} })
    const heading = { focus: vi.fn(), dataset: {}, tabIndex: 0 }
    const clear = landOnHeading(root as HTMLElement, heading as unknown as HTMLElement, 4, true)
    expect(root.scrollTop).toBe(4)
    expect(heading.focus).toHaveBeenCalledWith({ preventScroll: true })
    expect(heading.dataset).toHaveProperty('landed')
    clear()
    expect(heading.dataset).not.toHaveProperty('landed')
  })
})
