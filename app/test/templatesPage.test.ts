import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { Templates } from '../src/renderer/src/components/Templates'
import { hookTemplates } from '../src/main/notes/templatesIpc'
import { loadSettings, updateSettings } from '../src/main/settings'
import { setLanguage } from '../src/shared/i18n'
import { BUILT_IN_TEMPLATES, builtInTemplate, MAX_TEMPLATES, templateText, templateWhen, type Template, type TemplateInput } from '../src/shared/summaryTemplates'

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
const type = (id: string, value: string) => find(id)!.props.onChange({ target: { value } })
const settle = () => new Promise(done => setTimeout(done))
const save = async () => { find('template-form')!.props.onSubmit({ preventDefault() {} }); await settle() }
const named = (id: string) => (call('list') as Template[]).find(x => x.id === id)

let dir: string, file: string, main_: ReturnType<typeof hookTemplates>, list: () => readonly Template[]
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'yogurt-templates-page-')); file = join(dir, 'settings.json')
  hooks.values = []; main.sent = []
  main_ = hookTemplates({ settingsFile: file }); list = main_.list
  vi.stubGlobal('window', { yogurt: { templates: { save: async (x: TemplateInput) => call('save', x), delete: async (id: string) => call('delete', id), reset: async (id: string) => call('reset', id), restoreDefaults: async () => call('restore-defaults') } } })
})
afterEach(() => { setLanguage('en'); vi.unstubAllGlobals(); rmSync(dir, { recursive: true, force: true }) })

it('lists every built-in template', () => {
  for (const x of BUILT_IN_TEMPLATES) expect(find(`template-open-${x.id}`)).toBeDefined()
  expect(find('template-changed')).toBeUndefined()
})

it.each(BUILT_IN_TEMPLATES.map(x => [x.id, x] as const))('shows the whole text of %s, with nothing to save', async (id, x) => {
  await click(`template-open-${id}`)
  expect(find('template-text')!.props.value).toBe(templateText(x))
  expect(find('template-save')!.props.disabled).toBe(true)
})

it.each(['de', 'ar', 'ja'])('shows the built-in texts in English in %s, and keeps none of them as an edit', async lang => {
  setLanguage(lang)
  for (const x of BUILT_IN_TEMPLATES) {
    await click(`template-open-${x.id}`)
    expect(find('template-text')!.props.value).toBe(templateText(x))
    // when to use it is still in the app's language
    expect(find('template-when')!.props.value).not.toBe(templateWhen(x))
    expect(find('template-save')!.props.disabled).toBe(true)
    await save()
    expect(list()).toEqual(BUILT_IN_TEMPLATES)
    expect(loadSettings(file)).toEqual({})
  }
  await click('template-open-sales')
  type('template-when', 'A pitch.')
  await save()
  expect(loadSettings(file).summaryTemplates).toEqual([{ id: 'sales', when: 'A pitch.' }])
})

it('edits a built-in one, keeps only the change, and puts it back', async () => {
  await click('template-open-sales')
  // its name stays, and there is nothing to save or reset yet
  expect(find('template-name-field')).toBeUndefined()
  expect(find('template-save')!.props.disabled).toBe(true)
  expect(find('template-reset')).toBeUndefined()
  type('template-text', 'Only their wishes.\n\nThen next steps. ')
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
  expect(loadSettings(file).summaryTemplates).toEqual([{ id: 'sales', text: 'Only their wishes.\n\nThen next steps.', when: 'A pitch to a new customer.' }])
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
  await click('template-open-sales')
  expect(find('template-text')!.props.value).toBe(templateText(builtInTemplate('sales')!))
})

it('creates one of their own, and deletes it once confirmed', async () => {
  await click('template-new')
  type('template-name-field', 'Board')
  type('template-text', 'Votes, then money.')
  type('template-when', 'The board meets.')
  await save()
  const own = list().at(-1)!
  expect(own).toMatchObject({ name: 'Board', custom: true, when: 'The board meets.', text: 'Votes, then money.' })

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
  type('template-text', 'Votes.')
  await save()
  expect(find('template-error')!.props.children).toBe('Give the template a name.')
  type('template-name-field', 'Sales call')
  expect(find('template-error')).toBeUndefined()
  await save()
  expect(find('template-error')!.props.children).toBe('Another template has this name.')
  type('template-name-field', 'Board')
  type('template-text', ' \n ')
  await save()
  expect(find('template-error')!.props.children).toBe('Describe how to write the summary.')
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

it('opens one saved as a list of sections as text, and saves it that way', async () => {
  updateSettings(file, { summaryTemplates: [{ id: 'board', name: 'Board', sections: [{ title: 'Votes', about: 'Who voted.' }] }] as never })
  main_ = hookTemplates({ settingsFile: file })
  await click('template-open-board')
  const text = 'Split this into these sections, in this order:\nVotes: Who voted.'
  expect(find('template-text')!.props.value).toBe(text)
  type('template-when', 'The board meets.')
  await save()
  expect(loadSettings(file).summaryTemplates).toEqual([{ id: 'board', name: 'Board', text, when: 'The board meets.' }])
})

it('brings back the templates of a backup, sections too, and keeps the ones changed here', () => {
  expect(main_.saved()).toBeUndefined()
  call('save', { id: 'retro', name: '', text: 'Mine.' })
  main_.restore([{ id: 'retro', text: 'Theirs.' }, { id: 'sales', text: 'Only their wishes.' }, { id: 'board', name: 'Board', sections: [{ title: 'Votes' }] }, null])
  expect(named('retro')!.text).toBe('Mine.')
  expect(named('sales')).toMatchObject({ changed: true, text: 'Only their wishes.' })
  expect(named('board')).toMatchObject({ custom: true, text: 'Split this into these sections, in this order:\nVotes' })
  expect(loadSettings(file).summaryTemplates).toEqual(main_.saved())
  const before = main_.list()
  main_.restore([{ id: 'board', name: 'Old board', text: 'Old.' }])
  expect(main_.list()).toEqual(before)
})

it('deletes a built-in one once confirmed, for good', async () => {
  call('save', { id: 'sales', name: '', text: 'Only their wishes.' })
  await click('template-open-sales')
  await click('template-delete')
  expect(find('template-ask')!.props.title).toBe('Delete “Sales call”?')
  expect(named('sales')).toBeDefined()
  await click('template-ask-yes')
  expect(find('template-open-sales')).toBeUndefined()
  expect(list()).toEqual(BUILT_IN_TEMPLATES.filter(x => x.id !== 'sales'))
  // every window hears it, and with it the note's picker
  expect(main.sent.at(-1)).toEqual(['templates:changed', list()])
  expect(loadSettings(file).summaryTemplates).toEqual([{ id: 'sales', deleted: true }])
  hookTemplates({ settingsFile: file })
  expect(named('sales')).toBeUndefined()
  // nothing but restoring brings it back
  call('reset', 'sales')
  expect(call('save', { id: 'sales', name: '', text: 'Mine.' })).toEqual({ problem: 'invalid' })
  expect(named('sales')).toBeUndefined()
})

it('restores only the deleted ones, as they came', async () => {
  expect(find('template-restore-defaults')).toBeUndefined()
  call('save', { id: 'retro', name: '', text: 'Mine.' })
  call('save', { id: 'sales', name: '', text: 'Only their wishes.' })
  expect(find('template-restore-defaults')).toBeUndefined()
  for (const id of ['sales', 'standup']) call('delete', id)
  // its name is free now, so one of theirs can take it
  const { id } = call('save', { name: 'Sales call', text: 'My way to sell.', when: 'I sell.' }), mine = named(id)
  await click('template-restore-defaults')
  expect(list().map(x => x.id)).toEqual([...BUILT_IN_TEMPLATES.map(x => x.id), id])
  for (const back of ['sales', 'standup']) expect(named(back)).toEqual(builtInTemplate(back))
  expect(named('retro')).toMatchObject({ changed: true, text: 'Mine.' })
  expect(named(id)).toEqual(mine)
  expect(find('template-restore-defaults')).toBeUndefined()
  // with the same name as a built-in one, theirs can still be edited
  await click(`template-open-${id}`)
  type('template-text', 'My new way.')
  await save()
  expect(named(id)).toMatchObject({ name: 'Sales call', text: 'My new way.' })
  // but another can't take the name
  expect(call('save', { name: 'Sales call', text: 'A.' })).toEqual({ problem: 'name-taken' })
})

it('restores them also when the list of their own is full', () => {
  const own = Array.from({ length: MAX_TEMPLATES }, (_, i) => ({ id: `own-${i}`, name: `Own ${i}`, text: 'A.' }))
  updateSettings(file, { summaryTemplates: [{ id: 'sales', deleted: true }, ...own] })
  main_ = hookTemplates({ settingsFile: file })
  call('restore-defaults')
  expect(main_.saved()).toEqual(own)
  expect(named('sales')).toEqual(builtInTemplate('sales'))
})

it('says so when restoring fails, and stays on the list', async () => {
  call('delete', 'sales')
  window.yogurt.templates.restoreDefaults = async () => { throw new Error('disk full') }
  await click('template-restore-defaults')
  expect(find('template-error')!.props.children).toBe("Couldn't save your changes")
  expect(find('template-restore-defaults')!.props.disabled).toBe(false)
})

it('takes deleted built-in ones along in a backup, and never loses an edited one to it', () => {
  call('delete', 'sales'); call('delete', 'retro')
  const saved = JSON.parse(JSON.stringify(main_.saved()))
  // another Mac, where one of them was edited and another one deleted
  file = join(dir, 'other.json'); main_ = hookTemplates({ settingsFile: file })
  call('save', { id: 'retro', name: '', text: 'Mine.' }); call('delete', 'standup')
  main_.restore(saved)
  expect(named('sales')).toBeUndefined()
  expect(named('retro')!.text).toBe('Mine.')
  // one deleted here stays deleted, also when the backup has it, edited or not
  main_.restore([{ id: 'standup', text: 'Theirs.' }, { id: 'general', deleted: true }])
  expect(named('standup')).toBeUndefined()
  expect(named('general')).toEqual(builtInTemplate('general'))
  hookTemplates({ settingsFile: file })
  expect((call('list') as Template[]).map(x => x.id)).toEqual(BUILT_IN_TEMPLATES.map(x => x.id).filter(x => x !== 'sales' && x !== 'standup'))
})

it('never deletes General, whatever the page asks for', async () => {
  await click('template-open-general')
  expect(find('template-delete')).toBeUndefined()
  call('save', { id: 'general', name: '', text: 'Mine.' })
  expect(find('template-delete')).toBeUndefined()
  expect(find('template-reset')).toBeDefined()
  call('delete', 'general')
  expect(named('general')!.text).toBe('Mine.')
  call('reset', 'general')
  for (const odd of ['general', null, {}, 'nope']) { expect(call('delete', odd)).toEqual(BUILT_IN_TEMPLATES); expect(call('reset', odd)).toEqual(BUILT_IN_TEMPLATES) }
  expect(call('save', null)).toEqual({ problem: 'invalid' })
  expect(loadSettings(file)).toEqual({})
})
