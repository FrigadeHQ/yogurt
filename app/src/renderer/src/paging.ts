import { meetingListTime, type MeetingTime } from '../../shared/dates'
import type { MeetingCardsRequest, MeetingCursor } from '../../shared/types'

type Card = MeetingTime & { id: string }
type Fetch<C> = (o: MeetingCardsRequest) => Promise<C[]>
export type MeetingPage<C> = { cards: C[]; newer: boolean; more: boolean }
export type MeetingRange = { from?: MeetingCursor; count: number }

export function meetingCursor(card: Card): MeetingCursor {
  return { at: meetingListTime(card), id: card.id }
}

/** Reopen long lists in batches so the same rows are available when restoring the scroll position. */
const STEP = 500

export async function loadUpTo<C extends Card>(fetch: Fetch<C>, target: number, page: number, from?: MeetingCursor) {
  const want = Math.max(target, page)
  const cards: C[] = []
  while (cards.length < want) {
    const limit = Math.min(STEP, want - cards.length)
    const last = cards.at(-1)
    const got = await fetch(last ? { limit, before: meetingCursor(last) } : from ? { limit, from } : { limit })
    cards.push(...got)
    if (got.length < limit) return { cards, more: false }
  }
  return { cards, more: true }
}

/** Keep the same slice on refresh and when returning to the list. The first cursor is inclusive,
 * so removing its meeting naturally starts the next read at its successor. */
export async function reloadRange<C extends Card>(fetch: Fetch<C>, range: MeetingRange, page: number): Promise<MeetingPage<C>> {
  const { from, count } = range
  const result = await loadUpTo(fetch, count, from ? count : page, from)
  if (from && !result.cards.length) {
    // The entire tail disappeared while this view was away.
    const cards = await fetch({ after: from, limit: page })
    return { cards, newer: cards.length === page, more: false }
  }
  return { ...result, newer: !!from }
}

/** Two adjacent ranges sharing a boundary. Only the older range includes the destination.
 * Leave roughly a third of a page above it and the rest for the visible pane and its buffer. */
export async function loadAround<C extends Card>(fetch: Fetch<C>, anchor: MeetingCursor, page: number): Promise<MeetingPage<C>> {
  const above = Math.ceil(page / 3)
  const [head, tail] = await Promise.all([
    fetch({ after: anchor, limit: above }),
    fetch({ from: anchor, limit: page - above }),
  ])
  return { cards: [...head, ...tail], newer: head.length === above, more: tail.length === page - above }
}

export type Direction = 'newer' | 'older'

/** Trim only the distant end of a scrolled slice. Either boundary can be read back later. */
export async function extendPage<C extends Card>(fetch: Fetch<C>, current: MeetingPage<C>, direction: Direction, page: number, keep = Infinity): Promise<MeetingPage<C>> {
  const { cards, newer, more } = current
  if (!cards.length || !(direction === 'newer' ? newer : more)) return current
  const prepend = direction === 'newer'
  const got = await fetch(prepend
    ? { after: meetingCursor(cards[0]), limit: page }
    : { before: meetingCursor(cards[cards.length - 1]), limit: page })
  const have = new Set(cards.map(c => c.id))
  const fresh = got.filter(c => !have.has(c.id))
  const all = prepend ? [...fresh, ...cards] : [...cards, ...fresh]
  if (prepend) return { cards: all.slice(0, keep), newer: got.length === page, more: more || all.length > keep }
  return { cards: all.slice(-keep), newer: newer || all.length > keep, more: got.length === page }
}
