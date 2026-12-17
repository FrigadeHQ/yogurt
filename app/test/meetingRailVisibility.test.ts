import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { RAIL_TIMING, railActivity, railMovement } from '../src/renderer/src/meetingRail'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

const { hold } = RAIL_TIMING
function setup() {
  let visible = false
  const rail = railActivity(value => { visible = value })
  const shown = (ms = 0) => { vi.advanceTimersByTime(ms); return visible }
  return { rail, shown }
}

it('starts hidden and waits a full pause after the last scroll', () => {
  const { rail, shown } = setup()
  expect(shown()).toBe(false)
  rail.scroll()
  expect(shown()).toBe(true)
  expect(shown(hold - 1)).toBe(true)
  rail.scroll()
  expect(shown(hold - 1)).toBe(true)
  expect(shown(1)).toBe(false)
})

it('stays hidden when the list comes back at the place it was left, and shows on the first real scroll', () => {
  const { rail, shown } = setup()
  // The list was put back at 1200 before the rail listened; the event that follows reports the same place.
  const moved = railMovement(1200)
  const scrolledTo = (top: number) => { if (moved(top)) rail.scroll() }
  scrolledTo(1200)
  expect(shown(hold)).toBe(false)
  scrolledTo(1260)
  expect(shown()).toBe(true)
  scrolledTo(1260)
  expect(shown(hold - 1)).toBe(true)
  scrolledTo(1200)
  expect(shown(hold - 1)).toBe(true)
  expect(shown(1)).toBe(false)
})

it.each(['pointer', 'focus', 'preview', 'drag'] as const)('stays visible throughout %s, even when scrolling stops', reason => {
  const { rail, shown } = setup()
  rail.hold(reason, true)
  expect(shown()).toBe(true)
  rail.scroll()
  expect(shown(hold * 2)).toBe(true)
  rail.hold(reason, false)
  expect(shown(hold - 1)).toBe(true)
  expect(shown(1)).toBe(false)
})

it('waits for release when a drag leaves the rail and closes the preview', () => {
  const { rail, shown } = setup()
  rail.hold('pointer', true)
  rail.hold('preview', true)
  rail.hold('drag', true)
  rail.hold('pointer', false)
  rail.hold('preview', false)
  expect(shown(hold * 2)).toBe(true)
  rail.hold('drag', false)
  expect(shown(hold - 1)).toBe(true)
  expect(shown(1)).toBe(false)
})

it('cancels a pending hide on focus and waits for the last interaction to end', () => {
  const { rail, shown } = setup()
  rail.scroll()
  expect(shown(hold - 1)).toBe(true)
  rail.hold('focus', true)
  rail.hold('pointer', true)
  rail.hold('focus', false)
  expect(shown(hold * 2)).toBe(true)
  rail.hold('pointer', false)
  expect(shown(hold)).toBe(false)
})

it('ignores movement away from the edge and unrelated releases during the pause', () => {
  const { rail, shown } = setup()
  rail.hold('pointer', false)
  expect(shown()).toBe(false)
  rail.scroll()
  expect(shown(hold - 1)).toBe(true)
  rail.hold('pointer', false)
  rail.hold('drag', false)
  expect(shown(1)).toBe(false)
})

it('forgets pending hides and holds when the rail no longer fits', () => {
  const { rail, shown } = setup()
  rail.scroll()
  rail.dispose()
  expect(shown()).toBe(false)
  rail.hold('focus', true)
  expect(shown(hold * 2)).toBe(true)
  rail.dispose()
  expect(shown()).toBe(false)
  rail.scroll()
  expect(shown(hold)).toBe(false)
})
