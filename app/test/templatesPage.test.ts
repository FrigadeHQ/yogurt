import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { Templates } from '../src/renderer/src/components/Templates'
import { hookTemplates } from '../src/main/notes/templatesIpc'
import { loadSettings } from '../src/main/settings'
import { BUILT_IN_TEMPLATES, builtInTemplate, templateWhen, type Template, type TemplateInput } from '../src/shared/summaryTemplates'

/** The templates in Settings → Summary options, from the page through to settings.json */

const hooks = vi.hoisted(() => ({ values: [] as unknown[], state: 0 }))
const main = vi.hoisted(() => ({ handlers: new Map<string, Function>(), sent: [] as unknown[][] }))
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useState: (initial: unknown) => {
    const i = hooks.state++
    if (!(i in hooks.values)) hooks.values[i] = initial
    return [hooks.values[i], (next: unknown) => { hooks.values[i] = typeof next === 'function' ? next(hooks.values[i]) : next }]
  },
  useRef: (initial: unknown) => ({ current: initial }), useEffect: vi.fn(), useId: () => 'id',
}))
vi.mock('electron', () => ({ ipcMain: { handle: (channel: string, fn: Function) => main.handlers.set(channel, fn) },
  BrowserWindow: { getAllWindows: () => [{ isDestroyed: () => false, webContents: { send: (...x: unknown[]) => main.sent.push(x) } }] } }))
const call = (channel: string, x?: unknown) => main.handlers.get(`templates:${channel}`)!({}, x)
vi.mock('../src/renderer/src/useTemplates', () => ({ useTemplates: () => call('list') }))

type El = ReactElement<Record<string, any>>
function all(node: ReactNode, id: string): El[] {
  if (Array.isArray(node)) return node.flatMap(n => all(n, id))
  if (!isValidElement<Record<string, any>>(node)) return []
  return [...(node.props['data-testid'] === id || node.props.testId === id ? [node] : []), ...all(node.props.children, id)]
}
const draw = () => { hooks.state = 0; return Templates() }
const find = (id: string): El | undefined => all(draw(), id)[0]
const click = async (id: string) => { find(id)!.props.onClick(); await settle() }
const type = (id: string, value: string, at = 0) => all(draw(), id)[at].props.onChange({ target: { value } })
const settle = () => new Promise(done => setTimeout(done))
const save = async () => { find('template-form')!.props.onSubmit({ preventDefault() {} }); await settle() }
const named = (id: string) => (call('list') as Template[]).find(x => x.id === id)

let dir: string, file: string, list: () => readonly Template[]
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'yogurt-templates-page-')); file = join(dir, 'settings.json')
  hooks.values = []; main.sent = []
  list = hookTemplates({ settingsFile: file }).list
  vi.stubGlobal('window', { yogurt: { templates: { save: async (x: TemplateInput) => call('save', x), delete: async (id: string) => call('delete', id), reset: async (id: string) => call('reset', id) } } })
})
afterEach(() => { vi.unstubAllGlobals(); rmSync(dir, { recursive: true, force: true }) })

it('lists every built-in template', () => {
  for (const x of BUILT_IN_TEMPLATES) expect(find(`template-open-${x.id}`)).toBeDefined()
  expect(find('template-changed')).toBeUndefined()
})

it('edits a built-in one, keeps only the change, and puts it back', async () => {
  await click('template-open-sales')
  // its name stays, and there is nothing to save or reset yet
  expect(find('template-name-field')).toBeUndefined()
  expect(find('template-save')!.props.disabled).toBe(true)
  expect(find('template-reset')).toBeUndefined()
  type('template-section-title', 'Wishes')
  await save()
  // when to use it was left alone, so it still follows the app's language
  expect(named('sales')!.when).toBeUndefined()
  await click('template-open-sales')
  expect(find('template-when')!.props.value).toBe(templateWhen(builtInTemplate('sales')!))
  type('template-when', 'A pitch to\na new customer. ')
  await save()
  expect(find('templates')).toBeDefined()
  expect(find('template-changed')).toBeDefined()
  expect(named('sales')).toMatchObject({ changed: true, when: 'A pitch to a new customer.' })
  expect(loadSettings(file).summaryTemplates).toEqual([{ id: 'sales', sections: [{ key: 'needs', title: 'Wishes' }, { key: 'objections' }, { key: 'budget' }, { key: 'buying' }, { key: 'steps' }], when: 'A pitch to a new customer.' }])
  expect(main.sent.at(-1)).toEqual(['templates:changed', list()])
  // still there after a restart
  const before = named('sales')
  list = hookTemplates({ settingsFile: file }).list
  expect(named('sales')).toEqual(before)

  await click('template-open-sales')
  await click('template-reset')
  expect(named('sales')!.changed).toBe(true)
  await click('template-ask-yes')
  expect(list()).toEqual(BUILT_IN_TEMPLATES)
  expect(loadSettings(file)).toEqual({})
})

it('creates one of their own, with next steps kept last, and deletes it once confirmed', async () => {
  await click('template-new')
  type('template-name-field', 'Board')
  type('template-section-title', 'Votes')
  type('template-section-about', 'What was voted on.')
  await click('template-section-add')
  type('template-section-title', 'Budget', 1)
  type('template-when', 'The board meets.')
  await save()
  const own = list().at(-1)!
  expect(own).toMatchObject({ name: 'Board', custom: true, when: 'The board meets.', sections: [{ title: 'Votes', about: 'What was voted on.' }, { title: 'Budget', about: '' }, { key: 'steps' }] })

  await click(`template-open-${own.id}`)
  await click('template-delete')
  expect(find('template-ask')!.props.title).toBe('Delete “Board”?')
  expect(named(own.id)).toBeDefined()
  await click('template-ask-yes')
  expect(named(own.id)).toBeUndefined()
  expect(find('templates')).toBeDefined()
})

it('says what is missing and saves nothing', async () => {
  await click('template-new')
  type('template-section-title', 'Votes')
  await save()
  expect(find('template-error')!.props.children).toBe('Give the template a name.')
  type('template-name-field', 'Sales call')
  expect(find('template-error')).toBeUndefined()
  await save()
  expect(find('template-error')!.props.children).toBe('Another template has this name.')
  expect(loadSettings(file)).toEqual({})
})

it('asks before leaving with changes, and not without', async () => {
  await click('template-open-retro')
  await click('template-back')
  expect(find('templates')).toBeDefined()
  await click('template-open-retro')
  type('template-when', 'Looking back.')
  await click('template-back')
  expect(find('template-ask')!.props.title).toBe('Discard your changes?')
  await click('template-ask-yes')
  expect(find('templates')).toBeDefined()
  expect(list()).toEqual(BUILT_IN_TEMPLATES)
})

it('never deletes a built-in one, whatever the page asks for', () => {
  expect(call('delete', 'sales')).toEqual(BUILT_IN_TEMPLATES)
  for (const odd of [null, {}, 'nope']) { expect(call('delete', odd)).toEqual(BUILT_IN_TEMPLATES); expect(call('reset', odd)).toEqual(BUILT_IN_TEMPLATES) }
  expect(call('save', null)).toEqual({ problem: 'invalid' })
  expect(loadSettings(file)).toEqual({})
})
