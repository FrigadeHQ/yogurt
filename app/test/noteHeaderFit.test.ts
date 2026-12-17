import { afterEach, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Meeting } from '../src/shared/types'
import { NoteDate } from '../src/renderer/src/components/NoteDate'

afterEach(() => vi.unstubAllGlobals())

const eventTitle = 'BOWLS AND DOMION — a very long meeting title'
const startedAt = new Date(2026, 9, 5, 10, 30).getTime()

function linkedDate(title: string) {
  vi.stubGlobal('window', { yogurt: { capabilities: { calendar: true } } })
  const m = { title, startedAt, eventId: 'linked', eventTitle } as Meeting
  return renderToStaticMarkup(createElement(NoteDate, { m }))
}

it('keeps the full linked name available in the tooltip and accessible name after renaming the note', () => {
  const date = linkedDate('Launch review')
  expect(date).toContain(`title="${eventTitle}"`)
  expect(date).toContain(`aria-label="${eventTitle}, `)
})

it('keeps the event name and time accessible even when the heading already names the event', () => {
  const date = linkedDate(eventTitle)
  const label = date.match(/aria-label="([^"]+)"/)?.[1]
  expect(label).toContain(eventTitle)
  expect(label).toContain('10:30')
  expect(label).toBe(linkedDate('Launch review').match(/aria-label="([^"]+)"/)?.[1])
})
