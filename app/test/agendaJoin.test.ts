import { afterEach, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Agenda } from '../src/renderer/src/components/Agenda'

const fixture = vi.hoisted(() => ({ index: 0, day: {} as any, event: {} as any }))
vi.mock('react', async original => {
  const react = await original<typeof import('react')>()
  return { ...react, useState: (initial: any) => react.useState(fixture.index++ === 2 ? fixture.day : initial) }
})
vi.mock('../src/renderer/src/dates', async original => ({ ...await original<typeof import('../src/renderer/src/dates')>(), useDay: () => new Date().toDateString() }))
vi.mock('../src/renderer/src/components/People', async original => ({ ...await original<typeof import('../src/renderer/src/components/People')>(), useMyName: () => '' }))
vi.mock('../src/renderer/src/motion', async original => ({ ...await original<typeof import('../src/renderer/src/motion')>(), usePopoverPresence: () => ({ value: fixture.event, props: {} }) }))
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

function renderAgenda(offset: number, prepared = false) {
  vi.useFakeTimers()
  const start = +new Date(2026, 10, 16, 12)
  vi.setSystemTime(start + offset)
  vi.stubGlobal('window', { matchMedia: () => ({ matches: true }) })
  fixture.index = 0
  fixture.event = { id: 'event', title: 'Review', start, end: start + 1_800_000, attendees: [], url: prepared ? null : 'https://call.example/meeting',
    note: prepared ? { id: 'note', state: 'prepared' } : undefined }
  fixture.day = { at: start, status: 'granted', events: [fixture.event] }
  const html = renderToStaticMarkup(createElement(Agenda, { revision: 0, onStart: async () => {}, onOpen() {} }))
  return {
    row: html.match(/<article\b.*?<\/article>/)?.[0] ?? '',
    details: html.match(/<dialog\b.*?<\/dialog>/)?.[0] ?? '',
  }
}

it.each([[-600_001, false], [-600_000, true], [0, true], [1_800_000, false]])('uses the same Join window in the agenda at offset %s', (offset, visible) => {
  const { row, details } = renderAgenda(Number(offset))
  expect(details).toContain('event-details-content')
  expect(details.includes('Join meeting')).toBe(visible)
  expect(details.includes('href="https://call.example/meeting"')).toBe(visible)
  expect(row).toContain('Review')
  expect(row.match(/<button\b/g)).toHaveLength(1)
  expect(row).not.toContain('Join meeting')
  expect(row).not.toContain('Prepare note')
  if (offset === -600_000) {
    expect(row).toContain('Starts in 10 min')
    expect(details).toContain('Prepare note')
  }
})

it('keeps the prepared note in event details and the countdown on the upcoming row', () => {
  const { row, details } = renderAgenda(-60_000, true)
  expect(row).toContain('Starts in 1 min')
  expect(row).toContain('Has notes')
  expect(row).not.toContain('Open note')
  expect(details).toContain('Open note')
  expect(details).not.toContain('Join meeting')
})
