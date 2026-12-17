import { describe, expect, it, vi } from 'vitest'
import type { MeetingCardsRequest } from '../src/shared/types'
import { extendPage, loadAround, meetingCursor, reloadRange } from '../src/renderer/src/paging'

function library(size: number) {
  const rows = Array.from({ length: size }, (_, i) => ({
    id: String(size - i).padStart(5, '0'), startedAt: 10000 - Math.floor(i / 3), title: 'Planning',
  }))
  const read = vi.fn(async ({ before, after, from, limit }: MeetingCardsRequest) => {
    const cursor = before ?? after ?? from
    const i = cursor ? rows.filter(row => row.startedAt > cursor.at ||
      row.startedAt === cursor.at && (before ? row.id >= cursor.id : row.id > cursor.id)).length : 0
    return after ? rows.slice(Math.max(0, i - limit), i) : rows.slice(i, i + limit)
  })
  return { rows, read }
}

describe('Paging around a date', () => {
  it('reads only the neighbors of an exact meeting even deep inside the list and between equal times', async () => {
    const { rows, read } = library(3000)
    const anchor = meetingCursor(rows[2791])
    const result = await loadAround(read, anchor, 40)
    expect(read).toHaveBeenCalledTimes(2)
    expect(result.cards).toHaveLength(40)
    const i = result.cards.findIndex(c => c.id === anchor.id)
    expect(i).toBeGreaterThan(0)
    expect(result.cards).toEqual(rows.slice(2791 - i, 2791 - i + 40))
    expect(result.newer && result.more).toBe(true)
  })

  it('walks from an anchor to both ends and back with no missing or repeated meetings', async () => {
    const { rows, read } = library(317)
    let page = await loadAround(read, meetingCursor(rows[223]), 40)
    for (const direction of ['newer', 'older', 'newer'] as const) {
      const ids = page.cards.map(c => c.id)
      const above = direction === 'newer'
      while (above ? page.newer : page.more) {
        const previous = new Set(page.cards.map(c => c.id))
        page = await extendPage(read, page, direction, 40, 120)
        expect(page.cards.length).toBeLessThanOrEqual(120)
        const start = rows.indexOf(page.cards[0])
        expect(page.cards).toEqual(rows.slice(start, start + page.cards.length))
        const added = page.cards.filter(c => !previous.has(c.id)).map(c => c.id)
        if (above) ids.unshift(...added)
        else ids.push(...added)
      }
      expect(ids).toEqual((above ? rows.slice(0, ids.length) : rows.slice(-ids.length)).map(c => c.id))
    }
  })

  it('keeps anchored refreshes local, follows edits and deletions, and can still find a new first row', async () => {
    const { rows, read } = library(200)
    const page = await loadAround(read, meetingCursor(rows[160]), 40)
    const from = meetingCursor(page.cards[0])
    const edited = { ...rows[160], title: 'Review' }
    rows[160] = edited
    rows.splice(rows.indexOf(page.cards[0]), 1)
    rows.unshift({ id: 'new', startedAt: 12000, title: 'New' })
    read.mockClear()
    let refreshed = await reloadRange(read, { from, count: page.cards.length }, 40)
    expect(read).toHaveBeenCalledExactlyOnceWith({ from, limit: 40 })
    expect(refreshed.cards[0]).toEqual(page.cards[1])
    expect(refreshed.cards).toContainEqual(edited)
    while (refreshed.newer) refreshed = await extendPage(read, refreshed, 'newer', 40)
    expect(refreshed.cards).toEqual(rows.slice(0, refreshed.cards.length))
  })

  it('recovers the preceding meetings if the whole saved tail was removed', async () => {
    const { rows, read } = library(100)
    const from = meetingCursor(rows[75])
    rows.splice(75)
    expect(await reloadRange(read, { from, count: 25 }, 40)).toEqual({ cards: rows.slice(-40), newer: true, more: false })
  })
})
