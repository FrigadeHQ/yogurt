import { expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { MeetingCard } from '../src/shared/types'
import { PastCard, PastNotes } from '../src/renderer/src/screens/Home'
import { timeOf } from '../src/shared/dates'
import { meetingStatus } from '../src/shared/meetingStatus'

vi.mock('../src/renderer/src/i18n', async original => ({ ...await original<typeof import('../src/renderer/src/i18n')>(), useLanguage: () => 'en' }))
vi.mock('../src/renderer/src/components/TrashToast', () => ({ toasts: { add: vi.fn(), close: vi.fn() } }))
vi.mock('../src/renderer/src/components/FolderPicker', () => ({
  FolderPicker: () => null,
  FolderChip: ({ rowFolders, children }: { rowFolders: MeetingCard['folders']; children: ReactNode }) => rowFolders?.length ? children : createElement('button', { 'data-testid': 'row-suggestion' }, 'Suggested folder'),
}))
const meeting: MeetingCard = { id: 'meeting', title: 'Planning', state: 'done', startedAt: 1, endedAt: 60001, attendees: [], folders: [], preview: '', eventId: null, app: null, language: null, titleSource: 'user' }
const render = (props: Partial<Parameters<typeof PastCard>[0]> = {}) => renderToStaticMarkup(createElement(PastCard, { c: meeting, me: '', onOpen() {}, ...props }))

it('uses the event day and time for a late recording and the recording start without a linked time', () => {
  const startedAt = new Date(2026, 11, 14, 11, 19).getTime()
  const eventStartedAt = new Date(2026, 11, 13, 10, 45).getTime()
  const card = { ...meeting, startedAt, eventId: 'calendar', eventStartedAt }
  const html = renderToStaticMarkup(createElement(PastNotes, { cards: [card], day: '', more: false, sentinel() {}, onOpen() {} }))
  expect(html).toContain(`data-row-heading="${new Date(eventStartedAt).toDateString()}"`)
  expect(html).toContain(`<time>${timeOf(eventStartedAt)}</time>`)
  for (const c of [{ ...card, eventId: null }, { ...card, eventStartedAt: null }]) {
    expect(render({ c })).toContain(`<time>${timeOf(startedAt)}</time>`)
  }
})

it('opts into dates in the left column with the time on hover, preserving the default time and linked event date', () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 11, 20, 16))
  try {
    for (const [startedAt, label] of [
      [new Date(2026, 11, 20, 14, 11).getTime(), 'Today'],
      [new Date(2026, 11, 19, 9).getTime(), 'Yesterday'],
      [new Date(2026, 11, 18, 10).getTime(), 'Dec 18'],
      [new Date(2025, 11, 18, 10).getTime(), 'Dec 18, 2025'],
    ] as const) {
      const c = { ...meeting, startedAt }
      const date = `<time dateTime="${new Date(startedAt).toISOString()}" title="${timeOf(startedAt)}">${label}</time>`
      const html = render({ c, showDate: true })
      expect(html).toContain(date)
      expect(html.indexOf(date)).toBeLessThan(html.indexOf('meeting-description'))
      expect(render({ c })).toContain(`<time>${timeOf(startedAt)}</time>`)
    }
    const eventStartedAt = new Date(2026, 11, 18, 10).getTime()
    const c = { ...meeting, startedAt: Date.now(), eventId: 'calendar', eventStartedAt }
    expect(render({ c, showDate: true })).toContain(`title="${timeOf(eventStartedAt)}">Dec 18</time>`)
    expect(render({ c: { ...c, eventId: null }, showDate: true })).toContain('>Today</time>')
    expect(render({ c: { ...c, eventStartedAt: null }, showDate: true })).toContain('>Today</time>')
    expect(render({ c, showDate: true, loading: true })).not.toContain('<time')
    expect(render({ c, showDate: true, fixed: true, when: 'Deletes tomorrow' })).not.toContain('<time')
  } finally { vi.useRealTimers() }
})

it('uses the short AI line ahead of a summary and leaves a note without either on one line', () => {
  const c = { ...meeting, gist: 'Ship on Friday.', preview: 'The team agreed to release this week.' }
  const text = render({ c }).replace(/<[^>]+>/g, '')
  expect(text).toContain(c.gist)
  expect(text).not.toContain(c.preview)
  expect(render({ c: { ...c, preview: '' } }).replace(/<[^>]+>/g, '')).toContain(c.gist)
  expect(render({ c: { ...meeting, state: 'prepared' } })).not.toContain('past-note-preview')
})

it('shows the preview once the summary status clears, even before the short line is ready', () => {
  const c = { ...meeting, preview: 'The team agreed to release this week.' }
  for (const summaryStatus of ['waiting', 'writing'] as const) {
    expect(render({ c: { ...c, summaryStatus } })).not.toContain('past-note-preview')
  }
  const done = render({ c: { ...c, summaryStatus: 'done' } })
  expect(done.replace(/<[^>]+>/g, '')).toContain(c.preview)
  expect(done).not.toContain('Summarizing')
})

it('shows an empty prepared note without attendees or a recording duration', () => {
  const html = render({ c: { ...meeting, state: 'prepared', endedAt: null } })
  expect(html).toContain('data-meeting-id="meeting"')
  expect(html).toContain('>Planning</strong>')
  expect(html).not.toContain('Personal notes')
  expect(html).not.toContain('past-note-attendees')
  expect(html).not.toContain('past-note-duration')
})

it('omits a lone owner, keeps other names and retains the loading placeholder', () => {
  const me = 'Sam Rivera'
  const owner = { name: 'Sam Rivera', email: null }
  expect(render({ me, c: { ...meeting, attendees: [owner] } })).not.toContain('past-note-attendees')
  const withOthers = render({ me, c: { ...meeting, attendees: [owner, { name: 'Mina Park', email: null }] } })
  expect(withOthers).toContain('past-note-attendees')
  expect(withOthers).toContain('>Mina<')
  const loading = render({ loading: true })
  expect(loading).toMatch(/<\/strong>.*class="loading-bar"/)
  expect(loading).not.toContain('past-note-attendees')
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

it('keeps private note text out of loading placeholders and trash rows', () => {
  const c = { ...meeting, preview: 'Unpublished draft' }
  expect(render({ c, loading: true }).replace(/<[^>]+>/g, '')).not.toContain(c.preview)
  expect(render({ c, fixed: true }).replace(/<[^>]+>/g, '')).not.toContain(c.preview)
})

it.each([false, true])('keeps the start time, title, people and status in reading order (selected %s)', selected => {
  const variants: Partial<MeetingCard>[] = [
    { state: 'recording' }, { state: 'recording', paused: true },
    ...(['preparing', 'queued', 'transcribing', 'waiting-model', 'waiting-recording', 'manual', 'stopped', 'error'] as const).map(transcriptionState => ({ transcriptionState })),
    ...(['transcribing', 'waiting', 'writing', 'failed'] as const).map(summaryStatus => ({ summaryStatus })),
  ]
  for (const attendees of [[], [{ name: 'Mina Park', email: null }]]) for (const variant of variants) {
    const c = { ...meeting, ...variant, attendees }
    const html = render({ c, showFolders: false, selected })
    const label = renderToStaticMarkup(createElement('span', null, meetingStatus(c)!.label))
    const start = `<time>${timeOf(c.startedAt)}</time>`
    expect(html).toContain(start)
    expect(html.indexOf(start)).toBeLessThan(html.indexOf('>Planning<'))
    expect(html.includes('data-testid="meeting-selected"')).toBe(selected)
    expect(html).not.toMatch(/data-icon="(Mic|FileText)"/)
    expect(html).not.toContain('Personal notes')
    expect(html.includes('past-note-attendees')).toBe(attendees.length > 0)
    if (attendees.length) expect(html.indexOf('>Planning<')).toBeLessThan(html.indexOf('>Mina<'))
    expect(html.indexOf(attendees.length ? '>Mina<' : '>Planning<')).toBeLessThan(html.indexOf(label.slice(6, -7)))
    expect(html).not.toContain('past-note-duration')
    expect(html).toContain('meeting-meta row-swap-meta')
    if (meetingStatus(c)!.kind === 'needs-you') expect(html.match(/meeting-meta[\s\S]*$/)?.[0]).not.toContain('<svg')
  }
})

it('keeps the document icon and deletion label in Trash', () => {
  const html = render({ fixed: true, showFolders: false, when: 'Deletes tomorrow' })
  expect(html).toContain('data-icon="FileText"')
  expect(html).toContain('Deletes tomorrow')
  expect(html).not.toContain('<time>')
})

it('shows a loader for queued work and a still dot when transcription is blocked', () => {
  for (const [state, icon, label] of [
    [{ transcriptionState: 'preparing' }, 'Loader', 'Transcribing'],
    [{ transcriptionState: 'queued' }, 'Loader', 'Transcribing'],
    [{ transcriptionState: 'transcribing' }, 'Loader', 'Transcribing'],
    [{ summaryStatus: 'transcribing' }, 'Loader', 'Transcribing'],
    [{ summaryStatus: 'waiting' }, 'Loader', 'Summarizing'],
    [{ summaryStatus: 'writing' }, 'Loader', 'Summarizing'],
    [{ transcriptionState: 'waiting-model' }, 'Circle', 'Waiting'],
    [{ transcriptionState: 'waiting-recording' }, 'Circle', 'Waiting'],
  ] as const) {
    const html = render({ c: { ...meeting, ...state }, showFolders: false })
    expect(html.match(/data-icon="(\w+)".*?<\/svg>([^<]+)/)?.slice(1)).toEqual([icon, label])
    expect(html).not.toContain('chat-step')
  }
})

it('places folders before the trailing status while keeping the meeting first in tab order', () => {
  const folder = { id: 'studio', name: 'Studio', icon: 'folder', color: 'orange' } as const
  for (const folders of [[], [folder]]) {
    const html = render({ c: { ...meeting, state: 'recording', folders } })
    expect(html).toMatch(/class="native-meeting-link"[^>]*>.*Recording.*<\/button>.*data-testid="(past-note-folder|row-suggestion)"/)
  }
  const css = readFileSync(new URL('../src/renderer/src/workspace.css', import.meta.url), 'utf8')
  expect(css).toMatch(/grid-template-columns:[^;]*\[folders\][^;]*\[status\]/)
})

it.each([false, true])('keeps the start time and a preview without a duration (selected %s)', selected => {
  const c = { ...meeting, durationMs: 42 * 60_000, preview: 'Review the proposal.' }
  const html = render({ c, selected })
  expect(html).toContain(`<time>${timeOf(c.startedAt)}</time>`)
  expect(html.replace(/<[^>]+>/g, '')).toContain(c.preview)
  expect(html).not.toContain('42 min')
  expect(html).not.toContain('past-note-duration')
  expect(render({ c, fixed: true }).replace(/<[^>]+>/g, '')).not.toContain(c.preview)
  expect(render({ c: { ...c, state: 'recording' } }).replace(/<[^>]+>/g, '')).not.toContain(c.preview)
})

it('keeps the full preview text in reading order for short, long and mixed-script notes', () => {
  for (const preview of ['Send the final draft by Friday.', '共有の設定を確認しました。 Review the access list.', 'Review the details. '.repeat(10)]) {
    const html = render({ c: { ...meeting, preview } })
    expect(html.match(/<bdi>(.*?)<\/bdi>/)?.[1].replace(/<[^>]+>/g, '')).toBe(preview)
  }
})

it.each([1, 2, 3, 9])('links the first two folders and counts only the rest (%i folders)', count => {
  const names = ['Customer interviews and follow-ups', 'Launch', 'Research', 'Studio', '1:1', 'Investors', 'Sales', 'Design', 'Planning'].slice(0, count)
  const folders = names.map((name, i) => ({
    name, id: String(i), icon: 'star' as const, color: 'violet' as const,
  }))
  const html = render({ c: { ...meeting, folders }, openFolder() {} })
  const links = html.match(/<button\b[^>]*data-testid="past-note-folder"[^>]*>.*?<\/button>/g) ?? []
  expect(links.map(link => link.replace(/<[^>]*>/g, ''))).toEqual(names.slice(0, 2))
  for (const [i, link] of links.entries()) {
    expect(link).toContain(`title="${names[i]}"`)
    expect(link).toContain('data-opens="true"')
    expect(link).not.toMatch(/disabled|tabindex="-1"/)
    expect(link).toContain('class="meeting-folder-dot" aria-hidden="true"')
  }
  const more = html.match(/<button\b[^>]*data-testid="folder-more"[^>]*>.*?<\/button>/g) ?? []
  expect(more.map(button => button.replace(/<[^>]*>/g, ''))).toEqual(count > 2 ? [`+${count - 2}`] : [])
  if (count > 2) {
    expect(more[0]).toContain(`aria-label="Folders +${count - 2}"`)
    expect(more[0]).toContain('aria-expanded="false"')
    expect(more[0]).not.toMatch(/disabled|tabindex="-1"|meeting-folder-dot/)
  }
  expect(html).not.toContain('data-folder-icon')
  const loading = render({ c: { ...meeting, folders }, loading: true })
  expect(loading).not.toContain('data-testid="past-note-folder"')
  for (const button of loading.match(/<button\b[^>]*>/g) ?? []) expect(button).toContain('disabled')
})

it('keeps statuses out of loading placeholders', () => {
  expect(render({ loading: true, c: { ...meeting, transcriptionState: 'manual' } })).not.toContain('Not transcribed')
})

it('says Waiting, with the reason on hover, while a dictation holds the summary, and Summarizing again after', () => {
  const c = { ...meeting, preview: 'The team agreed to release this week.', summaryStatus: 'waiting' as const }
  const held = render({ c: { ...c, summaryHeld: 'dictation' } })
  expect(held).toContain('title="Waiting for dictation to finish"')
  expect(held.replace(/<[^>]+>/g, '')).toContain('Waiting')
  expect(held).not.toContain('Summarizing')
  expect(held).not.toContain('data-icon="Loader"')
  expect(held).not.toContain('past-note-preview')
  const stopped = render({ c: { ...c, summaryStatus: 'transcribing', summaryHeld: 'dictation' } })
  expect(stopped).toContain('title="Waiting for dictation to finish"')
  expect(stopped).not.toContain('Transcribing')
  const running = render({ c })
  expect(running).toContain('Summarizing')
  expect(running).toContain('data-icon="Loader"')
  expect(running).not.toContain('Waiting')
  expect(running).not.toContain('title="Waiting for dictation to finish"')
})
