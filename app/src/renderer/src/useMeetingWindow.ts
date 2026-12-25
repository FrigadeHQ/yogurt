import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import type { RailRow } from '../../shared/meetingRail'
import type { MeetingCard, MeetingCursor } from '../../shared/types'
import { meetingLayout, meetingSpan, readingPosition, resumeReading, type MeetingSpan, type ReadingPosition } from './meetingLayout'
import { rememberedScroll } from './useScrollMemory'

type Source = {
  root: HTMLElement | null
  rows?: RailRow[]
  cards?: MeetingCard[]
  failed: boolean
  fetchAround: (anchor: MeetingCursor, count: number) => () => void
}

// Remember a row as well as the native offset. A recording can arrive while a note is open.
let saved: ReadingPosition | undefined
// The column is as wide when the list comes back, so its first layout is the one that was left.
let lastWidth = 0

/** The scrolling element owns one continuous document. Only its visible controls
 * and a buffer on either side need to be mounted. */
export function useMeetingWindow({ root, rows, cards, failed, fetchAround }: Source, day: string) {
  const [width, setWidth] = useState(lastWidth)
  const [span, setSpan] = useState<MeetingSpan>({ start: 0, end: 30 })
  const layout = useMemo(() => meetingLayout(rows ?? [], width), [rows, width, day])
  const { slots } = layout
  const mounted = useRef(span)
  const skipping = useRef(false)
  const origin = useRef(0)
  const restore = useRef<ReadingPosition | undefined>(undefined)
  const reveal = useCallback((top: number, scrolling = false) => {
    if (!root || !slots.length) return
    const current = mounted.current
    const next = meetingSpan(slots, top - origin.current, root.clientHeight, current)
    if (next === current) return
    // A short glide still needs the departure rows on its first frame.
    if (!scrolling && Math.abs(top - root.scrollTop) <= 2 * root.clientHeight) {
      const start = meetingSpan(slots, root.scrollTop - origin.current, root.clientHeight)
      next.start = Math.min(next.start, start.start)
      next.end = Math.max(next.end, start.end)
    }
    mounted.current = next
    skipping.current = scrolling && (current.end <= next.start || current.start >= next.end)
    // A large thumb drag can outrun the buffer in a frame. Commit those rows before paint.
    if (scrolling) flushSync(() => setSpan(next))
    else setSpan(next)
  }, [root, slots])

  useLayoutEffect(() => {
    if (!root) return
    const measure = () => {
      const style = getComputedStyle(root)
      const space = root.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
      setWidth(lastWidth = space < 360 ? 0 : space < 500 ? 360 : 500)
    }
    measure()
    const resize = new ResizeObserver(measure)
    resize.observe(root)
    return () => resize.disconnect()
  }, [root])

  useLayoutEffect(() => {
    if (!root || !slots.length) return
    const section = root.querySelector<HTMLElement>('.meeting-history')
    if (!section) return
    const measure = () => {
      origin.current = section.getBoundingClientRect().top - root.getBoundingClientRect().top + root.scrollTop
    }
    measure()
    const anchor = restore.current ?? (rememberedScroll('meetings') ? saved : undefined)
    if (anchor) {
      const top = origin.current + resumeReading(layout, anchor)
      if (Math.abs(top - root.scrollTop) > .5) root.scrollTop = top
    }
    const remember = () => {
      const y = root.scrollTop - origin.current
      saved = restore.current = y > 0 ? readingPosition(slots, y) : undefined
    }
    const follow = (event?: Event) => {
      remember()
      reveal(root.scrollTop, event?.type === 'scroll')
    }
    follow()
    const resize = new ResizeObserver(() => { measure(); follow() })
    resize.observe(root)
    resize.observe(root.querySelector('.library-page-heading')!)
    root.addEventListener('scroll', follow, { passive: true })
    root.addEventListener('meetingjump', follow)
    return () => {
      // A jump sets scrollTop before its scroll event; a new read of the list can come in between. Keep where it went.
      if (root.isConnected) remember()
      resize.disconnect()
      root.removeEventListener('scroll', follow)
      root.removeEventListener('meetingjump', follow)
    }
  }, [root, layout, slots, reveal])

  const details = useMemo(() => new Map(cards?.map(card => [card.id, card])), [cards])
  // Prefetch before reaching either edge. During a fast drag past entire pages,
  // keep painting titles and summaries and read details when the pointer settles.
  const from = Math.max(0, span.start - 8), to = Math.min(slots.length, span.end + 8)
  const missing = from < to && (!details.has(slots[from].id) || !details.has(slots[to - 1].id))
  useEffect(() => {
    if (!missing || failed) return
    const { id, at } = slots[Math.floor((from + to) / 2)]
    const read = () => fetchAround({ id, at }, Math.max(120, (to - from) * 2))
    if (!skipping.current) return read()
    let cancel: (() => void) | undefined
    const timer = setTimeout(() => { cancel = read() }, 60)
    return () => { clearTimeout(timer); cancel?.() }
  }, [from, to, slots, missing, failed, fetchAround])

  return useMemo(() => ({ layout, root, span, reveal, details }), [layout, root, span, reveal, details])
}

export type MeetingWindow = ReturnType<typeof useMeetingWindow>
