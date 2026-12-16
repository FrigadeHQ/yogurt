import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { pillBounds } from '../src/shared/dictation'

const area = { x: 100, y: 50, width: 1000, height: 700 }

it('sits at the bottom centre of the screen the person works on, a little above the edge', () => {
  expect(pillBounds(area, 200, 40)).toEqual({ x: 500, y: 676, width: 200, height: 40 })
})

// dragged once, it stays where it was put while the words make it grow, until the next dictation
it('keeps the centre and bottom it was dragged to as it grows', () => {
  const anchor = { x: 300, bottom: 400 }
  expect(pillBounds(area, 200, 40, anchor)).toEqual({ x: 200, y: 360, width: 200, height: 40 })
  expect(pillBounds(area, 360, 80, anchor)).toEqual({ x: 120, y: 320, width: 360, height: 80 })
})

it('never grows off the screen it was dragged to', () => {
  expect(pillBounds(area, 360, 40, { x: 110, bottom: 60 })).toEqual({ x: 100, y: 50, width: 360, height: 40 })
  expect(pillBounds(area, 360, 40, { x: 1090, bottom: 900 })).toEqual({ x: 740, y: 710, width: 360, height: 40 })
})

it('only the pill window shows the capsule as draggable, and its buttons stay buttons', () => {
  const css = readFileSync(new URL('../src/renderer/src/styles.css', import.meta.url), 'utf8')
  expect(css).toMatch(/html\.dictation \.dictation-capsule \{[^}]*cursor:grab/)
  // dragging it never starts selecting its words
  expect(css).toMatch(/html\.dictation \.dictation-capsule \{[^}]*user-select:none/)
  expect(css).toMatch(/html\.dictation \.dictation-pill-action \{[^}]*cursor:default/)
  // the same pill drawn in onboarding is part of a page, not a window to move
  expect(css).not.toMatch(/^\.dictation-capsule \{[^}]*cursor:grab/m)
})
