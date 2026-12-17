import { useLayoutEffect, useRef } from 'react'
import { daysAgo, meetingListTime, type MeetingTime } from '../../shared/dates'
import { DAY_HEADING } from './meetingLayout'
import type { MeetingWindow } from './useMeetingWindow'
import { glide, motion, scrollBehavior } from './motion'

type Destination = { kind: 'top' | 'page' | 'empty' } | { kind: 'day' | 'bottom'; key: string }
type ListedMeeting = MeetingTime & { id?: string }

export function resolveMeetingDate(at: number, cards: ListedMeeting[], more: boolean, now = Date.now(), id?: string): Destination {
  if (id) {
    // A page can end in the middle of a day, even between meetings with identical times.
    const meeting = cards.find(card => card.id === id)
    if (meeting) return { kind: 'day', key: new Date(meetingListTime(meeting)).toDateString() }
    const last = cards.at(-1)
    if (more && (!last || meetingListTime(last) >= at)) return { kind: 'page' }
    // The meeting disappeared during the jump. Fall back to its date.
  }
  const start = new Date(at).setHours(0, 0, 0, 0)
  if (start > now) return { kind: 'top' }
  const end = new Date(at).setHours(24, 0, 0, 0)
  // Newest first. Page until we have the requested day, both neighbors, or the end of history.
  const i = cards.findIndex(card => meetingListTime(card) < end)
  if (i < 0) {
    if (more) return { kind: 'page' }
    const oldest = cards.at(-1)
    return oldest ? { kind: 'bottom', key: new Date(meetingListTime(oldest)).toDateString() } : { kind: 'empty' }
  }
  let closest = meetingListTime(cards[i])
  const later = i > 0 ? meetingListTime(cards[i - 1]) : undefined
  if (closest < start && later != null && daysAgo(at, later) < daysAgo(closest, at)) {
    closest = later
  }
  return { kind: 'day', key: new Date(closest).toDateString() }
}

/** Glide to dates within two screens unless reduced motion is on. */
export function railTravel(distance: number, screen: number, reduced: boolean): 'glide' | 'instant' {
  return reduced || Math.abs(distance) > 2 * screen ? 'instant' : 'glide'
}

/** Show the new month immediately and briefly highlight the day that received focus. */
function markLanded(root: HTMLElement, heading: HTMLElement) {
  heading.dataset.landed = ''
  const timer = setTimeout(() => { delete heading.dataset.landed }, 1000)
  let frame = requestAnimationFrame(() => {
    frame = requestAnimationFrame(() => { delete root.dataset.landing })
  })
  return () => {
    cancelAnimationFrame(frame)
    clearTimeout(timer)
    delete root.dataset.landing
    delete heading.dataset.landed
  }
}

export function landOnHeading(root: HTMLElement, heading: HTMLElement, top: number, direct = false, meeting?: HTMLElement | null) {
  const distance = top - root.scrollTop
  const smooth = scrollBehavior() === 'smooth'
  const instant = direct && railTravel(distance, root.clientHeight, !smooth) === 'instant'
  if (instant) {
    root.dataset.landing = ''
    root.scrollTop = top
  } else if (!direct && Math.abs(distance) > root.clientHeight && smooth) {
    root.scrollTop = top - Math.sign(distance) * root.clientHeight
  }
  heading.tabIndex = -1
  const target = meeting ?? heading
  target.focus({ preventScroll: true })
  if (instant) return markLanded(root, heading)
  const listeners = new AbortController()
  const stop = glide(root, top, () => listeners.abort(), direct ? motion.surface : 300)
  const interrupt = () => { listeners.abort(); stop() }
  for (const event of ['wheel', 'touchstart', 'pointerdown', 'keydown']) {
    root.addEventListener(event, interrupt, { passive: true, signal: listeners.signal })
  }
  return interrupt
}

export function landOnTop(root: HTMLElement, reveal?: MeetingWindow['reveal']) {
  if (!root.scrollTop) return
  reveal?.(0)
  const heading = root.querySelector<HTMLElement>('h1')
  if (heading) return landOnHeading(root, heading, 0)
}

/** Resolve against the full order. Mount a distant target in the same layout
 * pass, so the first frame at the new position already contains its heading. */
export function useMeetingDateJump(request: { at: number; id?: string; direct?: boolean } | undefined, history: MeetingWindow, ready: boolean) {
  const { root, layout, reveal } = history
  const handled = useRef<typeof request>(undefined)
  const cleanup = useRef<(() => void) | undefined>(undefined)
  useLayoutEffect(() => () => { cleanup.current?.(); handled.current = undefined }, [request])
  useLayoutEffect(() => {
    if (!request || handled.current === request || !ready || !root || !layout.slots.length) return
    const target = resolveMeetingDate(request.at, layout.slots, false, request.direct ? request.at : undefined, request.id)
    const { kind } = target
    if (kind === 'empty' || kind === 'page') return
    if (kind === 'top') {
      handled.current = request
      cleanup.current = landOnTop(root, reveal)
      return
    }
    const section = root.querySelector<HTMLElement>('.meeting-history')
    if (!section) return
    const max = root.scrollHeight - root.clientHeight
    const inset = parseFloat(getComputedStyle(root).scrollPaddingTop)
    const origin = root.scrollTop + section.getBoundingClientRect().top - root.getBoundingClientRect().top
    if (!('key' in target)) return
    const index = request.id ? layout.positions.get(request.id) : undefined
    const slot = index != null ? layout.slots[index] : layout.slots.find(row => row.day === target.key)
    if (!slot) return
    let top = kind === 'bottom' ? max : 0
    let pin = false
    if (kind === 'day') {
      pin = !!request.id && slot.bottom - slot.heading > root.clientHeight - inset
      top = Math.max(0, Math.min(max, origin + (pin ? slot.top - DAY_HEADING : slot.heading) - inset))
    }
    const heading = root.querySelector<HTMLElement>(`[data-row-heading="${slot.day}"]`)
    const meeting = request.id ? root.querySelector<HTMLButtonElement>(`[data-meeting-id="${CSS.escape(request.id)}"]`) : null
    const first = layout.slots[history.span.start], last = layout.slots[history.span.end - 1]
    if (!heading || (index != null && !meeting) || !first || !last ||
        (history.span.start > 0 && top - origin < first.top) ||
        (history.span.end < layout.slots.length && top + root.clientHeight - origin > last.bottom)) {
      reveal(top)
      return
    }
    handled.current = request
    if (pin) heading.dataset.pinned = ''
    const stop = landOnHeading(root, heading, top, request.direct, meeting)
    if (request.direct) root.dispatchEvent(new Event('meetingjump'))
    const unpin = () => { delete heading.dataset.pinned }
    if (pin) meeting?.addEventListener('blur', unpin, { once: true })
    cleanup.current = () => {
      stop()
      if (pin) { meeting?.removeEventListener('blur', unpin); unpin() }
    }
  }, [request, ready, root, layout, reveal, history.span])
}
