import { beforeEach, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { FolderGlyph, FolderPill } from '../src/renderer/src/components/FolderAppearance'
import type { FolderIconId } from '../src/shared/folderAppearance'
import { language, setLanguage } from '../src/shared/i18n'
import type { Folder, Meeting, MeetingCard } from '../src/shared/types'
import { PastNotes } from '../src/renderer/src/screens/Home'
import { FolderChip, FolderPicker } from '../src/renderer/src/components/FolderPicker'
import { WorkspaceFolders } from '../src/renderer/src/folders'
import { People } from '../src/renderer/src/components/People'

const state = vi.hoisted(() => ({ all: [] as Folder[], mine: [] as Folder[] }))
vi.mock('../src/renderer/src/folders', async original => ({ ...await original<typeof import('../src/renderer/src/folders')>(), useFolderRead: () => ({ folders: state.mine }), useFolders: (id?: string) => id ? state.mine : state.all, setMeetingsInFolder: vi.fn() }))
vi.mock('../src/renderer/src/i18n', async original => ({ ...await original<typeof import('../src/renderer/src/i18n')>(), useLanguage: () => 'en' }))
vi.mock('../src/renderer/src/motion', async original => ({ ...await original<typeof import('../src/renderer/src/motion')>(), useReducedMotion: () => false }))
vi.mock('../src/renderer/src/components/TrashToast', () => ({ toasts: { add: vi.fn(), close: vi.fn() } }))
const suggested: Folder = { id: 'suggested', name: 'Customer research and planning', icon: 'rocket', color: 'violet', count: 0, createdAt: 1 }
const alpha: Folder = { ...suggested, id: 'alpha', name: 'Alpha' }
beforeEach(() => { state.all = [alpha, suggested]; state.mine = [] })
const chip = (row = false) => renderToStaticMarkup(createElement(FolderChip, { meetingId: 'meeting', onNew() {}, row, rowFolders: row ? state.mine : undefined, suggestion: { folder: suggested, dismiss() {} } }))

it('keeps empty People and Folder values as named, keyboard-accessible picker buttons', () => {
  const people = renderToStaticMarkup(createElement(People, { m: { id: 'meeting', attendees: [] } as unknown as Meeting }))
  const folders = renderToStaticMarkup(createElement(FolderChip, { meetingId: 'meeting' }))
  expect(folders).toMatch(/<svg[^>]*aria-hidden="true"[^>]*data-icon="Folder"/)
  expect(folders).not.toContain('data-folder-color=')
  for (const [html, label, popup] of [[people, 'Add attendees', 'dialog'], [folders, 'Add to folder', 'menu']]) {
    expect(html.replace(/<[^>]*>/g, '')).toBe(label)
    const buttons = html.match(/<button\b[^>]*>/g) ?? []
    expect(buttons).toHaveLength(1)
    expect(buttons[0]).toContain(`aria-haspopup="${popup}"`)
    expect(buttons[0]).toContain('aria-expanded="false"')
    expect(buttons[0]).not.toMatch(/disabled|tabindex="-1"/)
  }
})

it.each(['note', 'row'])('names the suggested folder and keeps its picker, dismiss and confirm actions accessible on the %s', surface => {
  const html = chip(surface === 'row')
  expect(html).toContain(`>${suggested.name}</span>`)
  expect(html).toContain('role="group" aria-label="Suggested"')
  expect(html).toContain('class="meeting-folder-dot" data-folder-color="violet" aria-hidden="true"')
  expect(html).not.toContain('data-folder-icon=')
  expect(html).not.toContain('planning?')
  const buttons = html.match(/<button\b[^>]*>/g) ?? []
  expect(buttons).toHaveLength(3)
  expect(buttons[0]).toContain('data-testid="note-folders"')
  expect(buttons[0]).toContain('aria-haspopup="menu"')
  expect(buttons[0]).toContain(`aria-label="${suggested.name}"`)
  expect(buttons[1]).toContain('data-testid="folder-suggestion-cancel"')
  expect(buttons[1]).toContain('aria-label="Dismiss suggestion"')
  expect(buttons[2]).toContain('data-testid="folder-suggestion-confirm"')
  expect(buttons[2]).toContain('aria-label="Add to folder"')
  for (const button of buttons) expect(button).not.toMatch(/disabled|tabindex="-1"/)
})

it('shows the filed chip when another folder was chosen', () => {
  state.mine = [alpha]
  const html = chip()
  expect(html).not.toContain('data-testid="folder-suggestion"')
  expect(html).toContain('>Alpha</span>')
})

it.each([1, 2, 3, 6])('keeps the full picker label with up to two named pills and a separate overflow button (%i folders)', count => {
  state.mine = [
    { ...alpha, icon: 'star' as const, color: 'amber' as const },
    suggested,
    { ...alpha, id: 'third', name: 'Release planning', icon: 'flag' as const, color: 'teal' as const },
    { ...alpha, id: 'fourth', name: 'Fourth' }, { ...alpha, id: 'fifth', name: 'Fifth' }, { ...alpha, id: 'sixth', name: 'Sixth' },
  ].slice(0, count)
  const html = chip()
  const names = state.mine.map(folder => folder.name)
  const buttons = html.match(/<button\b[^>]*>.*?<\/button>/g) ?? []
  expect(buttons).toHaveLength(count > 2 ? 2 : 1)
  expect(buttons[0]).toContain('data-testid="note-folders"')
  expect(buttons[0]).toContain('aria-haspopup="menu"')
  expect(buttons[0]).toContain('aria-expanded="false"')
  expect(buttons[0]).toContain(`aria-label="${names.join(', ')}"`)
  for (const button of buttons) expect(button).not.toMatch(/disabled|tabindex="-1"/)
  expect(html).not.toContain('data-folder-icon=')
  const labels = [names.slice(0, 2).join('')]
  if (count > 2) labels.push(`+${count - 2}`)
  expect(buttons.map(button => button.replace(/<[^>]*>/g, ''))).toEqual(labels)
  expect([...html.matchAll(/data-folder-color="([^"]+)"/g)].map(match => match[1])).toEqual(state.mine.slice(0, 2).map(folder => folder.color))
  if (count > 2) {
    expect(buttons[1]).toContain('data-testid="folder-more"')
    expect(buttons[1]).toContain('aria-expanded="false"')
    expect(buttons[1]).not.toContain('meeting-folder-dot')
  }
})

it.each([['de', 'Ordner', ', '], ['ar', 'المجلدات', '، ']])('localizes the overflow label and full picker name in %s', (locale, folders, separator) => {
  const initial = language()
  try {
    setLanguage(locale)
    state.mine = [alpha, suggested, { ...alpha, id: 'third', name: 'Design' }]
    const html = chip()
    expect(html).toContain(`aria-label="${state.mine.map(f => f.name).join(separator)}"`)
    const count = new Intl.NumberFormat(locale).format(1)
    expect(html).toContain(`aria-label="${folders} +${count}"`)
  } finally { setLanguage(initial) }
})

it('shows both filed chips in the same order as the checked picker options on the note and Meetings row', () => {
  state.all = [suggested, { ...alpha, id: 'other', name: 'Other' }, alpha]
  state.mine = [alpha, suggested]
  const picker = renderToStaticMarkup(createElement(FolderPicker, { meetingId: 'meeting', testId: 'picker', onNew() {} }))
  const checked = [...picker.matchAll(/<button[^>]*aria-checked="true"[^>]*>(.*?)<\/button>/g)].map(match => match[1].replace(/<[^>]*>/g, ''))
  expect(checked).toEqual([suggested.name, alpha.name])
  const card: MeetingCard = { id: 'meeting', title: 'Budget review', state: 'done', startedAt: 1, endedAt: 2, preview: '', eventId: null, app: null, language: null, titleSource: 'user', attendees: [], folders: state.mine }
  const note = createElement(FolderChip, { meetingId: card.id })
  const row = createElement(PastNotes, { cards: [card], day: '', more: false, sentinel() {}, onOpen() {} })
  for (const target of [note, row]) {
    const html = renderToStaticMarkup(createElement(WorkspaceFolders, { value: state.all }, target))
    expect([...html.matchAll(/class="meeting-folder-name">([^<]+)</g)].map(match => match[1])).toEqual(checked)
    if (target === note) expect(html).toContain(`aria-label="${checked.join(', ')}"`)
  }
  expect(card.folders).toEqual([alpha, suggested])
})

it('shares folder labels without nesting buttons, and retains Home navigation and loading behavior', () => {
  const folder = { ...alpha, name: 'Research and planning across the entire customer journey' }
  const onClick = vi.fn()
  const home = FolderPill({ folder, onClick, loading: false })
  expect(home.type).toBe('button')
  expect(home.props.onClick).toBe(onClick)
  expect(home.props.title).toBe(folder.name)
  expect(FolderPill({ folder, onClick, loading: true }).props.disabled).toBe(true)
  expect(renderToStaticMarkup(home)).toContain('class="meeting-folder-dot"')
  expect(renderToStaticMarkup(home)).not.toContain('data-folder-icon=')
  const note = FolderPill({ folder })
  expect(note.type).toBe('span')
  expect(note.props.title).toBe(folder.name)
  expect(renderToStaticMarkup(note)).toContain(`>${folder.name}</span>`)
  expect(renderToStaticMarkup(note)).toContain('class="meeting-folder-dot" aria-hidden="true"')
  expect(renderToStaticMarkup(note)).not.toContain('data-folder-icon=')
})

it('hides row suggestions for any existing membership', () => {
  for (const folders of [[alpha], [suggested], [alpha, suggested]]) {
    state.mine = folders
    expect(chip(true)).toBe('')
    expect(chip()).not.toContain('data-testid="folder-suggestion"')
  }
})

it('has no empty frame when the folder hook refreshes before the Meetings list', () => {
  const row = (folders: Folder[]) => renderToStaticMarkup(createElement(FolderChip, {
    meetingId: 'meeting', row: true, rowFolders: folders,
    suggestion: { folder: suggested, dismiss() {} },
    children: folders.map(folder => createElement('button', { key: folder.id, 'data-testid': 'past-note-folder' }, folder.name)),
  }))
  expect(row([])).toContain('data-testid="folder-suggestion"')
  state.mine = [suggested]
  // The hook's newer result must not hide a pill still absent from the list snapshot.
  expect(row([])).toContain('data-testid="folder-suggestion"')
  const filed = row([suggested])
  expect(filed).toContain('data-testid="past-note-folder"')
  expect(filed).not.toContain('data-testid="folder-suggestion"')
  state.mine = []
  expect(row([suggested])).toBe(filed)
})

it('switches the note straight from the suggestion to its normal folder chip', () => {
  expect(chip()).toContain('data-testid="folder-suggestion"')
  state.mine = [suggested]
  const filed = chip()
  expect(filed).toContain('data-testid="note-folders"')
  expect(filed).toContain(`>${suggested.name}</span>`)
  expect(filed).not.toContain('data-testid="folder-suggestion"')
  expect(filed).not.toContain('Add to folder</span>')
})

it('tags the suggested folder where it already sits in the list, without moving or selecting it', () => {
  const picker = (suggestedId?: string) => renderToStaticMarkup(createElement(FolderPicker, { meetingId: 'meeting', suggestedId, testId: 'picker', onNew() {} }))
  const html = picker(suggested.id)
  expect(html.indexOf('Alpha')).toBeLessThan(html.indexOf(suggested.name))
  expect(html).toContain('>Suggested</span>')
  expect(html.match(/aria-checked="false"/g)).toHaveLength(2)
  const normal = picker()
  expect(normal.indexOf('Alpha')).toBeLessThan(normal.indexOf(suggested.name))
  expect(normal).not.toContain('>Suggested</span>')
})

it('tabs directly from the meeting through each folder in order', () => {
  for (const folders of [[], [alpha], [alpha, suggested]]) {
    const card: MeetingCard = { id: 'meeting', title: 'Budget review', state: 'done', startedAt: 1, endedAt: 2, preview: '', eventId: null, app: null, language: null, titleSource: 'user', attendees: [], folders }
    const html = renderToStaticMarkup(createElement(PastNotes, { cards: [card], day: '', more: false, sentinel() {}, onOpen() {} }))
    const buttons = [...html.matchAll(/<button\b[^>]*>/g)].map(match => match[0])
    expect(buttons[0]).toContain('class="native-meeting-link"')
    const controls = buttons.slice(1)
    expect(controls).toHaveLength(folders.length)
    controls.forEach((button, index) => {
      expect(button).toContain('data-testid="past-note-folder"')
      expect(button).toContain(`title="${folders[index].name}"`)
    })
    for (const button of buttons) expect(button).not.toMatch(/disabled|tabindex/)
  }
})

it('keeps a distinct drawing for each stored folder icon', () => {
  const stored = [
    'folder', 'star', 'heart', 'flag', 'bookmark', 'briefcase', 'users', 'handshake', 'message', 'video', 'calendar', 'clock',
    'target', 'lightbulb', 'rocket', 'code', 'palette', 'megaphone', 'graduation', 'book', 'flask', 'coffee', 'house', 'plane',
  ] satisfies FolderIconId[]
  const glyphs = stored.map(icon => {
    const html = renderToStaticMarkup(createElement(FolderGlyph, { appearance: { icon, color: 'violet' } }))
    expect(html).toContain(`data-folder-icon="${icon}"`)
    expect(html).toContain('data-folder-color="violet"')
    return html.match(/<svg[^>]*>(.*?)<\/svg>/)![1]
  })
  expect(new Set(glyphs).size).toBe(stored.length)
})

it('uses secondary ink only for the empty folder action, retaining the named folder color', () => {
  const empty = renderToStaticMarkup(createElement(FolderChip, { meetingId: 'meeting' }))
  expect(empty).toContain('data-empty="true"')
  expect(chip()).not.toContain('data-empty="true"')
  state.mine = [alpha]
  expect(chip()).not.toContain('data-empty="true"')
  expect(chip()).toContain('data-folder-color="violet"')
})
