import { describe, expect, it } from 'vitest'
import { emptyTrash, moveToTrash, purgeTrash } from '../src/main/trash'
import { TRASH_DAYS, nextTrashChange, trashCutoff, trashDaysLeft } from '../src/shared/trash'

const DAY = 24 * 60 * 60 * 1000

describe('days left in the Trash', () => {
  it.each([
    [-DAY, 0], [-1, 0], [0, 0], [1, 0], [DAY - 1, 0], [DAY, 1], [DAY + 1, 1],
    [2 * DAY - 1, 1], [2 * DAY, 2], [5 * DAY, 5], [29 * DAY, 29],
    [TRASH_DAYS * DAY - 1, TRASH_DAYS - 1], [TRASH_DAYS * DAY, TRASH_DAYS],
  ])('with %i ms left, shows %i whole days and changes at the next boundary', (remaining, days) => {
    const now = Date.parse('2026-12-11T18:00:00Z')
    const trashedAt = trashCutoff(now) + remaining
    expect(trashDaysLeft(trashedAt, now)).toBe(days)
    expect(days * DAY).toBeLessThanOrEqual(Math.max(0, remaining))
    const next = nextTrashChange(trashedAt, now)
    if (!days) expect(next).toBeUndefined()
    else {
      expect(next).toBeGreaterThan(now)
      expect(trashDaysLeft(trashedAt, next! - 1)).toBe(days)
      expect(trashDaysLeft(trashedAt, next!)).toBe(days - 1)
    }
  })

  it.each(['2026-03-08T01:30:00-08:00', '2026-11-01T01:30:00-07:00'])('uses elapsed days across daylight saving changes from %s', start => {
    const trashedAt = Date.parse(start)
    expect(trashDaysLeft(trashedAt, trashedAt + DAY)).toBe(TRASH_DAYS - 1)
    expect(trashDaysLeft(trashedAt, trashedAt + DAY + 1)).toBe(TRASH_DAYS - 2)
  })
})

describe('emptying the Trash', () => {
  it('deletes every meeting in it for good, one at a time, and counts the ones that could not go', async () => {
    const asked: string[] = []
    const r = await emptyTrash({
      store: { trashed: () => [{ id: 'a' }, { id: 'b' }, { id: 'c' }] },
      remove: async (id) => { asked.push(id); return id === 'b' ? 'failed' : 'deleted' },
    })
    expect(asked).toEqual(['a', 'b', 'c'])
    expect(r).toEqual({ deleted: 2, failed: 1 })
  })
  it('a meeting already gone counts as deleted', async () => {
    expect(await emptyTrash({ store: { trashed: () => [{ id: 'a' }] }, remove: async () => 'missing' })).toEqual({ deleted: 1, failed: 0 })
  })
})

describe('the Trash empties itself', () => {
  it(`after ${TRASH_DAYS} days in it, a meeting is deleted for good`, async () => {
    const now = 100 * DAY
    const asked: number[] = []
    const removed: string[] = []
    await purgeTrash({
      store: { trashedBefore: (at) => { asked.push(at); return ['old'] } },
      remove: async (id) => { removed.push(id); return 'deleted' },
    }, now)
    expect(asked).toEqual([trashCutoff(now)])
    expect(trashCutoff(now)).toBe(now - 30 * DAY)
    expect(removed).toEqual(['old'])
  })
  it('a failure is left for next time, never thrown', async () => {
    await expect(purgeTrash({ store: { trashedBefore: () => ['x'] }, remove: async () => { throw new Error('busy') } }, 0)).resolves.toBeUndefined()
  })
})

describe('moving a meeting to the Trash', () => {
  const rig = (state: 'done' | 'recording' = 'done') => {
    const log: string[] = []
    const meetings = new Map([['a', { id: 'a', state }]])
    const d = {
      store: { meeting: (id: string) => meetings.get(id), trashMeeting: (id: string) => { log.push(`trash ${id}`); return state !== 'recording' } },
      moved: (id: string) => { log.push(`moved ${id}`) },
    }
    return { log, d }
  }
  it('moves it and tells the windows', () => {
    const { log, d } = rig()
    expect(moveToTrash('a', d)).toBe('trashed')
    expect(log).toEqual(['trash a', 'moved a'])
  })
  it('never while it records, and nothing for an id that is not a meeting', () => {
    const { log, d } = rig('recording')
    expect(moveToTrash('a', d)).toBe('recording')
    expect(moveToTrash('zz', d)).toBe('missing')
    expect(moveToTrash('../x', d)).toBe('missing')
    expect(log).toEqual([])
  })
})
