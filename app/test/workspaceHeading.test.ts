import { readFileSync } from 'node:fs'
import { afterEach, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Workspace } from '../src/renderer/src/components/Workspace'
import { saveAgendaOpen } from '../src/renderer/src/agenda'

const storage = new Map<string, string>()
afterEach(() => { storage.clear(); vi.unstubAllGlobals() })

const folders = [{ id: 's1', name: 'Acme & co', createdAt: 1, count: 2, icon: 'folder' as const, color: 'default' as const }]
function workspace(route: string, meeting?: { id: string; title: string }, calendar = false) {
  const localStorage = { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) }
  vi.stubGlobal('window', { localStorage, yogurt: { capabilities: { calendar } }, matchMedia: () => ({ matches: false }), innerWidth: 1200, addEventListener() {}, removeEventListener() {} })
  vi.stubGlobal('document', { getElementById: () => null })
  return renderToStaticMarkup(createElement(Workspace, { route, meeting, folders, go() {}, search() {}, shortcuts() {}, dismissDialogs() {}, collapsed: false, sidebarMotion: false, toggleSidebar() {}, children: null }))
}
const heading = (route: string, meeting?: { id: string; title: string }) => workspace(route, meeting).match(/<header\b[\s\S]*?<\/header>/)?.[0] ?? ''

it('keeps page names out of every top bar, with a named region and both history controls', () => {
  for (const [route, label] of [
    ['', 'Meetings'], ['/meetings', 'Meetings'], ['/note/a', 'Launch &amp; review'],
    ['/chat', 'Ask'], ['/chat/abc-1', 'Ask'], ['/folder/s1', 'Acme &amp; co'],
    ['/folder/gone', 'Folder'], ['/search', 'Search meetings'], ['/shared-links', 'Shared links'], ['/trash', 'Trash'],
    ['/people', 'People'], ['/people/person-1', 'People'], ['/people/companies', 'Companies'], ['/people/companies/company-1', 'Companies'],
  ]) {
    const html = workspace(route, { id: 'a', title: 'Launch & review' })
    expect(html).not.toContain('workspace-heading')
    expect(html).toContain(`role="region" aria-label="${label}"`)
    expect(html).toContain('data-testid="nav-back"')
    expect(html).toContain('data-testid="nav-forward"')
  }
})

it('keeps a saved chat marked as the current Ask page in navigation', () => {
  expect(workspace('/chat/abc-1')).toMatch(/data-testid="nav-chat"[^>]*aria-current="page"/)
})

it.each([
  ['/people', 'people'], ['/people/person-1', 'people'], ['/people/companies-person', 'people'],
  ['/people/companies', 'companies'], ['/people/companies/company-1', 'companies'], ['/note/a', undefined],
] as const)('keeps two directory sidebar items and selects only the parent of %s', (route, selected) => {
  const html = workspace(route)
  const buttons = [...html.matchAll(/<button\b[^>]*data-testid="nav-(people|companies)"[^>]*>[\s\S]*?<\/button>/g)]
  expect(buttons.map(([, id]) => id)).toEqual(['people', 'companies'])
  for (const [button, id] of buttons) {
    expect(button.includes('aria-current="page"')).toBe(id === selected)
    expect(button).toContain(`aria-label="${id === 'people' ? 'People' : 'Companies'}"`)
    expect(button).toContain(`data-icon="${id === 'people' ? 'Users' : 'Building'}"`)
    expect(button).toContain('width="16" height="16" viewBox="0 0 24 24"')
    expect(button).toContain('stroke-width="2"')
  }
})

it('keeps the flexible breadcrumb draggable and only its buttons non-draggable', () => {
  for (const route of ['', '/note/a', '/shared-links']) {
    const html = heading(route)
    expect(html).toContain('class="workspace-breadcrumb drag"')
    const breadcrumb = html.match(/<div class="workspace-breadcrumb[^\"]*">([\s\S]*?)<\/div>/)![1]
    const controls = [...breadcrumb.matchAll(/<button\b[^>]*>/g)]
    expect(controls).toHaveLength(2)
    for (const [button] of controls) expect(button).toMatch(/class="[^"]*\bno-drag\b/)
    expect(breadcrumb.match(/no-drag/g)).toHaveLength(controls.length)
  }
})

it('the top bar slots and the Agenda header buttons opt out of the window drag', () => {
  // Electron cuts no-drag holes in document order, so a control without one under the full-width strip drags or zooms the window instead.
  const css = ['styles.css', 'workspace.css'].map(f => readFileSync(new URL(`../src/renderer/src/${f}`, import.meta.url), 'utf8')).join('').replace(/\/\*[\s\S]*?\*\//g, '')
  const noDrag = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, , body]) => /-webkit-app-region:\s*no-drag/.test(body)).flatMap(([, selectors]) => selectors.split(',').map(s => s.trim()))
  const slots = [...workspace('/note/a').matchAll(/<div id="(workspace-[a-z-]*actions)" class="([^"]*)"/g)]
  expect(slots.map(([, id]) => id)).toEqual(['workspace-note-actions', 'workspace-actions', 'workspace-agenda-actions'])
  for (const [, id, classes] of slots) expect(classes.split(' ').filter(c => noDrag.includes(`.${c}`)), id).not.toEqual([])
  expect(noDrag).toContain('.agenda-header>button')
})

it('leaves the meeting title on the page while retaining both history controls', () => {
  for (const route of ['/note/a', '/note/b']) {
    const html = heading(route, { id: 'a', title: 'Launch & review' })
    expect(html).not.toContain('workspace-heading')
    expect(html).not.toContain('Launch')
    expect(html).not.toContain('>Meeting</span>')
    expect(html).toContain('data-testid="nav-back"')
    expect(html).toContain('data-testid="nav-forward"')
  }
})

it('keeps the calendar controller around every workspace page, independent of the route', () => {
  for (const route of ['', '/meetings', '/note/a', '/chat', '/chat/a', '/folder/s1', '/search', '/shared-links', '/trash']) {
    expect(workspace(route)).toContain('class="workspace-agenda"')
    expect(workspace(route)).toContain('class="workspace-page"')
  }
})

function expectAgenda(route: string, open: boolean) {
  const html = workspace(route, undefined, true)
  const panel = html.match(/<div id="home-agenda"[^>]*>/)?.[0]
  expect(panel, route).toBeDefined()
  expect(panel?.includes('inert'), route).toBe(!open)
  expect(html.includes('aria-label="Agenda"'), route).toBe(open)
}

it('offers the calendar on supported pages and starts notes with Agenda closed', () => {
  for (const route of ['', '/meetings', '/note/a', '/chat', '/chat/a', '/folder/s1', '/search', '/shared-links', '/trash']) {
    expectAgenda(route, route !== '/note/a')
    expect(workspace(route, undefined, false)).not.toContain('id="home-agenda"')
  }
})

it('remembers Agenda separately for notes and the rest of the workspace', () => {
  expectAgenda('/meetings', true)
  saveAgendaOpen(false)
  saveAgendaOpen(true, true)
  expectAgenda('/note/b', true)
  expectAgenda('/meetings', false)
  expectAgenda('/folder/s1', false)
})
