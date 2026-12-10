import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { ShareMenu } from '../src/renderer/src/components/ShareMenu'
import { LOCALES, setLanguage } from '../src/shared/i18n'
import type { SharedLink } from '../src/shared/sharing'

const hooks = vi.hoisted(() => ({ values: [] as unknown[], refs: [] as { current: unknown }[], state: 0, ref: 0, effect: 0,
  effects: [] as { deps?: unknown[]; run: () => void | (() => void); cleanup?: () => void; pending: boolean }[] }))
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useState: (initial: unknown) => {
    const i = hooks.state++
    if (!(i in hooks.values)) hooks.values[i] = typeof initial === 'function' ? initial() : initial
    return [hooks.values[i], (next: unknown) => { hooks.values[i] = typeof next === 'function' ? next(hooks.values[i]) : next }]
  },
  useRef: (initial: unknown) => hooks.refs[hooks.ref++] ?? (hooks.refs[hooks.ref - 1] = { current: initial }),
  useCallback: (fn: unknown) => fn,
  useEffect: (run: () => void | (() => void), deps?: unknown[]) => {
    const i = hooks.effect++, prev = hooks.effects[i]
    hooks.effects[i] = { run, deps, cleanup: prev?.cleanup, pending: !prev || !deps || deps.some((dep, n) => dep !== prev.deps?.[n]) }
  },
}))
vi.mock('../src/renderer/src/motion', () => ({ usePopoverPresence: (value: unknown) => ({ value, props: {} }) }))
vi.mock('../src/renderer/src/components/TrashToast', () => ({ toasts: { add: vi.fn(), close: vi.fn() }, retryToast: vi.fn() }))

const live: SharedLink = { id: 'link', meetingId: 'note', title: 'Planning', startedAt: 1, createdAt: 2, expiresAt: 2000, transcript: false, status: 'live', meetingDeleted: false }
const list = vi.fn(), copyLink = vi.fn(), copy = vi.fn(), save = vi.fn(), beforeUse = vi.fn()
let props: Parameters<typeof ShareMenu>[0], changed: () => void
let tree: ReactNode
function draw() {
  hooks.state = 0; hooks.ref = 0; hooks.effect = 0
  tree = ShareMenu(props)
  for (const effect of hooks.effects) if (effect.pending) {
    effect.cleanup?.(); effect.cleanup = effect.run() || undefined; effect.pending = false
  }
  return tree
}
const settle = async () => { for (let i = 0; i < 4; i++) await Promise.resolve(); draw() }
type Element = ReactElement<Record<string, any>>
const elements = (node: ReactNode): Element[] => Array.isArray(node) ? node.flatMap(elements) : isValidElement<Record<string, any>>(node) ? [node, ...elements(node.props.children)] : []
const find = (id: string) => elements(tree).find(el => el.props['data-testid'] === id)!
const rows = () => elements(find('share-menu')).filter(el => el.props.role === 'menuitem')
const open = async () => { draw(); await settle(); if (!find('share-button').props['aria-expanded']) find('share-button').props.onClick({ detail: 0 }); draw(); await settle() }
beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(1000); vi.clearAllMocks()
  hooks.values = []; hooks.refs = []; hooks.effects = []
  props = { id: 'note', shown: 'enhanced', status: 'done', hasEnhanced: true, hasNotes: true, hasTranscript: true, trashed: false, beforeUse }
  list.mockResolvedValue([]); beforeUse.mockResolvedValue(true); copy.mockResolvedValue('copied'); save.mockResolvedValue('saved')
  copyLink.mockResolvedValue({ meetingId: 'note', share: live, copied: true })
  vi.stubGlobal('window', { addEventListener: vi.fn(), removeEventListener: vi.fn(), yogurt: { platform: 'darwin', share: { list, copyLink, copy, save, onChange: (fn: () => void) => { changed = fn; return vi.fn() } } } })
  vi.stubGlobal('document', { addEventListener: vi.fn(), removeEventListener: vi.fn(), activeElement: null })
})
afterEach(() => { hooks.effects.forEach(effect => effect.cleanup?.()); setLanguage('en'); vi.useRealTimers(); vi.unstubAllGlobals() })

it.each([false, true])('puts link, copy and export in one Share menu (live link=%s)', async linked => {
  list.mockResolvedValue(linked ? [live] : [])
  await open()
  expect(find('share-export-menu')).toBeUndefined()
  expect(find('share-button').props).toMatchObject({ 'aria-haspopup': 'menu', 'aria-expanded': true })
  expect(rows().map(row => row.props['data-testid'])).toEqual([
    ...(linked ? ['share-copy-link', 'share-link-settings'] : ['share-create-link']),
    'share-copy-summary', 'share-copy-notes', 'share-copy-transcript', 'share-export',
  ])
  expect(copyLink).not.toHaveBeenCalled()
  expect(beforeUse).not.toHaveBeenCalled()
})

it.each([false, true])('opens the existing dialog only after saving succeeds (%s)', async saved => {
  beforeUse.mockResolvedValue(saved)
  await open()
  find('share-create-link').props.onClick(); await settle()
  expect(beforeUse).toHaveBeenCalledOnce()
  expect(elements(tree).some(el => typeof el.type === 'function' && el.type.name === 'ShareDialog')).toBe(saved)
  if (!saved) expect(find('share-said').props['data-tone']).toBe('error')
})

it('copies the existing link with Copied feedback and opens settings through the same save guard', async () => {
  list.mockResolvedValue([live]); await open()
  find('share-copy-link').props.onClick(); await settle()
  expect(copyLink).toHaveBeenCalledExactlyOnceWith('note')
  expect(beforeUse).not.toHaveBeenCalled()
  expect(find('share-said').props['data-tone']).toBe('copied')
  expect(find('share-success')).toBeDefined()
  await open(); find('share-link-settings').props.onClick(); await settle()
  expect(beforeUse).toHaveBeenCalledOnce()
  expect(elements(tree).some(el => typeof el.type === 'function' && el.type.name === 'ShareDialog')).toBe(true)
})

it('reports a failed copy without claiming the link was copied', async () => {
  list.mockResolvedValue([live]); copyLink.mockRejectedValueOnce(new Error('clipboard'))
  await open(); find('share-copy-link').props.onClick(); await settle()
  expect(find('share-said').props['data-tone']).toBe('error')
  expect(find('share-success')).toBeUndefined()
})

it('updates from share changes, ignores an older response, and switches back at expiry', async () => {
  await open()
  let reply!: (value: SharedLink[]) => void
  list.mockImplementationOnce(() => new Promise(resolve => { reply = resolve }))
  changed()
  list.mockResolvedValue([live]); changed(); await settle()
  reply([]); await settle()
  expect(find('share-copy-link')).toBeDefined()
  await vi.advanceTimersByTimeAsync(1000); draw()
  expect(find('share-copy-link')).toBeUndefined()
  expect(find('share-create-link').props.disabled).toBe(false)
})

it('ignores a previous note response and allows the existing dialog to handle a metadata read failure', async () => {
  let reply!: (value: SharedLink[]) => void
  list.mockImplementationOnce(() => new Promise(resolve => { reply = resolve }))
  draw(); props = { ...props, id: 'second' }; list.mockRejectedValue(new Error('read')); draw(); await settle()
  reply([live]); await settle(); await open()
  expect(find('share-copy-link')).toBeUndefined()
  expect(find('share-create-link').props.disabled).toBe(false)
  find('share-create-link').props.onClick(); await settle()
  const dialog = elements(tree).find(el => typeof el.type === 'function' && el.type.name === 'ShareDialog')!
  expect(dialog.props.id).toBe('second')
})

it.each(['waiting', 'writing'] as const)('keeps Create link available while summary copy/export wait during %s', async status => {
  props = { ...props, status }; await open()
  expect(find('share-create-link').props).toMatchObject({ disabled: false, 'aria-description': undefined })
  expect(JSON.stringify(find('share-create-link').props.children)).not.toContain('Writing the summary')
  for (const id of ['share-copy-summary', 'share-export']) {
    expect(find(id).props).toMatchObject({ disabled: true, 'aria-description': 'Writing the summary' })
  }
  expect(find('share-copy-notes').props.disabled).toBe(false)
  expect(find('share-copy-transcript').props.disabled).toBe(false)
  expect(copy).not.toHaveBeenCalled(); expect(save).not.toHaveBeenCalled()
  props = { ...props, shown: 'mine' }; draw()
  expect(find('share-export').props.disabled).toBe(false)
  find('share-create-link').props.onClick(); await settle()
  expect(beforeUse).toHaveBeenCalledOnce()
  expect(elements(tree).some(el => typeof el.type === 'function' && el.type.name === 'ShareDialog')).toBe(true)
})

it('disables empty copy choices and leaves existing link settings usable for an unavailable note', async () => {
  props = { ...props, hasEnhanced: false, hasNotes: false, hasTranscript: false, trashed: true }; await open()
  expect(find('share-copy-summary').props).toMatchObject({ disabled: true, 'aria-description': 'No summary yet.' })
  for (const id of ['share-copy-notes', 'share-copy-transcript']) expect(find(id).props).toMatchObject({ disabled: true, 'aria-description': 'Nothing to copy yet' })
  expect(find('share-create-link').props.disabled).toBe(true)
  list.mockResolvedValue([{ ...live, problem: 'storage' }]); changed(); await settle()
  expect(find('share-copy-link').props).toMatchObject({ disabled: true, 'aria-description': 'Unavailable' })
  expect(find('share-link-settings').props.disabled).toBeUndefined()
})

it('preserves copy targets, the save guard, transcript copying and the copy shortcut', async () => {
  await open(); find('share-copy-summary').props.onClick(); await settle()
  expect(copy).toHaveBeenLastCalledWith('note', 'notes', 'enhanced')
  await open(); find('share-copy-notes').props.onClick(); await settle()
  expect(copy).toHaveBeenLastCalledWith('note', 'notes', 'mine')
  beforeUse.mockClear()
  await open(); find('share-copy-transcript').props.onClick(); await settle()
  expect(copy).toHaveBeenLastCalledWith('note', 'transcript', 'enhanced')
  expect(beforeUse).not.toHaveBeenCalled()
  const key = vi.mocked(window.addEventListener).mock.calls.filter(([name]) => name === 'keydown').at(-1)![1] as (e: unknown) => void
  key({ key: 'C', shiftKey: true, metaKey: true, ctrlKey: false, altKey: false, repeat: false, preventDefault() {} }); await settle()
  expect(copy).toHaveBeenLastCalledWith('note', 'notes', 'enhanced')
  expect(beforeUse).toHaveBeenCalledOnce()
})

it('skips disabled rows with the arrows and returns focus to Share on Escape', async () => {
  props = { ...props, status: 'writing' }; await open()
  let focused = ''
  for (const row of rows()) {
    const element = { disabled: row.props.disabled, focus: () => { focused = row.props['data-testid']; Object.assign(document, { activeElement: element }) } }
    row.props.ref(element)
  }
  find('share-button').props.ref.current = { focus: () => { focused = 'share-button' } }
  const menu = find('share-menu')
  menu.props.ref({}); expect(focused).toBe('share-create-link')
  const key = (key: string) => menu.props.onKeyDown({ key, preventDefault() {}, stopPropagation() {} })
  key('ArrowDown'); expect(focused).toBe('share-copy-notes')
  key('ArrowDown'); expect(focused).toBe('share-copy-transcript')
  key('ArrowDown'); expect(focused).toBe('share-create-link')
  key('ArrowUp'); expect(focused).toBe('share-copy-transcript')
  key('Escape'); expect(focused).toBe('share-button')
  draw(); expect(find('share-menu')).toBeUndefined()
})

it('translates both new link actions in every locale', async () => {
  for (const locale of LOCALES) {
    setLanguage(locale.id); await open()
    const text = JSON.stringify(find('share-create-link').props.children)
    expect(text).not.toContain('undefined')
    if (locale.id !== 'en') expect(text).not.toContain('Create link…')
    list.mockResolvedValue([live]); changed(); await settle()
    if (locale.id !== 'en') expect(find('share-link-settings').props.children.at(-1)).not.toBe('Link settings…')
    list.mockResolvedValue([]); changed(); await settle()
  }
})
