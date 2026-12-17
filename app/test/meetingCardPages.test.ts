import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openStore, type Store } from '../src/main/store'
import { meetingCursor } from '../src/renderer/src/paging'

const ids = (cards: Array<{ id: string }>) => cards.map(card => card.id)
const base = { endedAt: null, eventId: null, app: null, attendees: [], state: 'done' as const }

describe('meeting cards around a cursor', () => {
  let store: Store
  beforeEach(() => { store = openStore(':memory:') })
  afterEach(() => store.close())

  it('returns the nearest cards on both sides in display order across equal event times', () => {
    for (const id of ['a', 'd', 'b', 'f', 'e', 'c']) {
      store.createMeeting({ ...base, title: id, startedAt: 10, eventId: id, eventStartedAt: 30 }, id)
    }
    const cursor = { at: 30, id: 'c' }
    expect(ids(store.meetingCards({ after: cursor, limit: 2 }))).toEqual(['e', 'd'])
    expect(ids(store.meetingCards({ from: cursor, limit: 2 }))).toEqual(['c', 'b'])
    expect(ids(store.meetingCards({ before: cursor, limit: 2 }))).toEqual(['b', 'a'])
  })

  it('reaches both ends from a middle page without missing or repeating a meeting', () => {
    for (let i = 0; i < 173; i++) store.createMeeting({ ...base, title: `Review ${i}`, startedAt: Math.floor(i / 7) })
    const list = store.meetingRail()
    const cursor = { at: list[89].at, id: list[89].id }
    const cards = [...store.meetingCards({ after: cursor, limit: 20 }), ...store.meetingCards({ from: cursor, limit: 20 })]
    expect(ids(cards)).toEqual(ids(list.slice(69, 109)))
    for (let i = 0; i < 2; i++) {
      cards.unshift(...store.meetingCards({ after: meetingCursor(cards[0]), limit: 40 }))
      cards.push(...store.meetingCards({ before: meetingCursor(cards.at(-1)!), limit: 40 }))
    }
    expect(ids(cards)).toEqual(ids(list))
    expect(store.meetingCards({ after: meetingCursor(cards[0]), limit: 40 })).toEqual([])
    expect(store.meetingCards({ before: meetingCursor(cards.at(-1)!), limit: 40 })).toEqual([])
  })

  it('refreshes the same boundary when the anchor is trashed or new meetings arrive', () => {
    const make = (startedAt: number) => store.createMeeting({ ...base, startedAt, title: `Call ${startedAt}` })
    const [older, current, newer] = [10, 20, 30].map(make)
    const anchor = meetingCursor(current)
    const read = () => ids([...store.meetingCards({ after: anchor, limit: 1 }), ...store.meetingCards({ from: anchor, limit: 1 })])
    expect(read()).toEqual([newer.id, current.id])
    store.trashMeeting(current.id)
    const inserted = make(25)
    expect(read()).toEqual([inserted.id, older.id])
    store.restoreMeeting(current.id)
    expect(read()).toEqual([inserted.id, current.id])
  })

  it('applies folder and trash filters before limiting either half of a page', () => {
    const folder = store.createFolder('Planning').id
    const meetings = [1, 2, 3, 4, 5, 6].map(startedAt => store.createMeeting({ ...base, startedAt, title: `Plan ${startedAt}` }))
    for (const i of [0, 2, 3, 5]) store.addToFolder(folder, meetings[i].id)
    store.trashMeeting(meetings[3].id)
    const cursor = meetingCursor(meetings[2])
    expect(ids(store.meetingCards({ folder, after: cursor, limit: 1 }))).toEqual([meetings[5].id])
    expect(ids(store.meetingCards({ folder, from: cursor, limit: 2 }))).toEqual([meetings[2].id, meetings[0].id])
  })
})
