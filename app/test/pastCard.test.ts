import { expect, it, vi } from 'vitest'
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { MeetingCard } from '../src/shared/types'
import { PastCard } from '../src/renderer/src/screens/Home'
import { meetingStatus } from '../src/shared/meetingStatus'

vi.mock('../src/renderer/src/components/FolderPicker', () => ({
  FolderPicker: () => null,
  FolderChip: ({ rowFolders, children }: { rowFolders: MeetingCard['folders']; children: ReactNode }) => rowFolders?.length ? children : createElement('button', { 'data-testid': 'row-suggestion' }, 'Suggested folder'),
}))
const meeting: MeetingCard = { id: 'meeting', title: 'Planning', state: 'done', startedAt: 1, endedAt: 60001, attendees: [], folders: [], preview: '', eventId: null, app: null, language: null, titleSource: 'user' }
const render = (props: Partial<Parameters<typeof PastCard>[0]> = {}) => renderToStaticMarkup(createElement(PastCard, { c: meeting, me: '', onOpen() {}, ...props }))

it('shows an empty prepared note with Personal notes and no recording duration', () => {
  const html = render({ c: { ...meeting, state: 'prepared', endedAt: null } })
  expect(html).toContain('data-meeting-id="meeting"')
  expect(html).toContain('>Planning</strong>')
  expect(html).toContain('>Personal notes</span>')
  expect(html).not.toContain('past-note-duration')
})

it('places the suggestion beside the meeting button without nesting interactive controls', () => {
  const html = render()
  expect(html).toContain('data-testid="row-suggestion"')
  expect(html.indexOf('</button>')).toBeLessThan(html.indexOf('data-testid="row-suggestion"'))
  let depth = 0
  for (const [tag] of html.matchAll(/<\/?button\b[^>]*>/g)) {
    depth += tag.startsWith('</') ? -1 : 1
    expect(depth).toBeLessThanOrEqual(1)
  }
  expect(depth).toBe(0)
})

it('does not offer suggestions for filed meetings, trash, loading rows or lists without folder pills', () => {
  const folder = { id: 'folder', name: 'Planning', icon: 'folder' as const, color: 'violet' as const, count: 1 }
  for (const props of [{ c: { ...meeting, folders: [folder] } }, { fixed: true }, { loading: true }, { showFolders: false }]) {
    expect(render(props)).not.toContain('data-testid="row-suggestion"')
  }
  expect(render({ c: { ...meeting, folders: [folder] } })).toContain('data-testid="past-note-folder"')
})

it('keeps people before every status in the accessible reading order, replacing time and duration', () => {
  const variants: Partial<MeetingCard>[] = [
    { state: 'recording' }, { state: 'recording', paused: true },
    ...(['preparing', 'queued', 'transcribing', 'waiting-model', 'waiting-recording', 'manual', 'stopped', 'error'] as const).map(transcriptionState => ({ transcriptionState })),
    ...(['transcribing', 'waiting', 'writing', 'failed'] as const).map(summaryStatus => ({ summaryStatus })),
  ]
  for (const attendees of [[], [{ name: 'Mina Park', email: null }]]) for (const variant of variants) {
    const c = { ...meeting, ...variant, attendees }
    const html = render({ c, showFolders: false })
    const label = renderToStaticMarkup(createElement('span', null, meetingStatus(c)!.label))
    const people = attendees.length ? 'Mina' : 'Personal notes'
    expect(html.indexOf('>Planning<')).toBeLessThan(html.indexOf(`>${people}`))
    expect(html.indexOf(`>${people}`)).toBeLessThan(html.indexOf(label.slice(6, -7)))
    expect(html).not.toContain('<time>')
    expect(html).not.toContain('past-note-duration')
    expect(html).toContain('meeting-meta row-swap-meta')
    if (meetingStatus(c)!.kind === 'needs-you') expect(html.match(/meeting-meta[\s\S]*$/)?.[0]).not.toContain('<svg')
  }
})

it('keeps time and duration for normal rows, and statuses out of loading placeholders', () => {
  expect(render()).toContain('<time>')
  expect(render()).toContain('past-note-duration')
  expect(render({ loading: true, c: { ...meeting, transcriptionState: 'manual' } })).not.toContain('Not transcribed')
})
