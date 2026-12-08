import { afterEach, expect, it, vi } from 'vitest'
import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { Settings } from '../src/renderer/src/screens/Settings'
import { SettingsToggle } from '../src/renderer/src/components/SettingsToggle'
import { DictationSettings } from '../src/renderer/src/components/DictationSettings'

// Exercise the real component handlers with persistent hook state, without a browser.
const hooks = vi.hoisted(() => ({ cells: [] as unknown[], index: 0 }))
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useState: (initial: unknown) => {
    const cells = hooks.cells, i = hooks.index++
    if (!(i in cells)) cells[i] = typeof initial === 'function' ? initial() : initial
    return [cells[i], (value: unknown) => { cells[i] = typeof value === 'function' ? value(cells[i]) : value }]
  },
  useRef: (value: unknown) => {
    const i = hooks.index++
    if (!(i in hooks.cells)) hooks.cells[i] = { current: value }
    return hooks.cells[i]
  },
  useCallback: (fn: unknown) => fn,
  useEffect: () => {}, useLayoutEffect: () => {},
}))
vi.mock('../src/renderer/src/useScrollMemory', () => ({ useScrollMemory: () => ({ current: null }), rememberedScroll: () => 0 }))
vi.mock('../src/renderer/src/components/TrashToast', () => ({ toasts: { close: vi.fn() }, retryToast: vi.fn() }))
import { retryToast } from '../src/renderer/src/components/TrashToast'

function host<T>(render: () => T, cells: unknown[] = []) {
  return () => {
    const previous = { ...hooks }
    hooks.cells = cells; hooks.index = 0
    try { return render() } finally { Object.assign(hooks, previous) }
  }
}
function elements(node: ReactNode): ReactElement<Record<string, any>>[] {
  if (Array.isArray(node)) return node.flatMap(elements)
  if (!isValidElement<Record<string, any>>(node)) return []
  return [node, ...elements(node.props.children)]
}
const deferred = () => {
  let resolve!: () => void, reject!: (error: Error) => void
  const promise = new Promise<void>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks() })

it('clicking one setting leaves sibling toggles enabled and preserves their saved state', async () => {
  const saved = deferred(), write = vi.fn(() => saved.promise)
  vi.stubGlobal('window', { yogurt: { os: 'darwin', capabilities: {}, settings: { setOpenAtLogin: write } } })
  const settings = host(() => Settings({}), [{}, 'notDetermined', { openAtLogin: false, showInMenuBar: true, recordingIndicator: 'pill' }])
  const find = (id: string) => elements(settings()).find(e => e.props['data-testid'] === id)!
  const login = host(() => SettingsToggle(find('login-toggle').props as any))
  const indicator = () => find('recording-indicator')
  const pending = login().props.onClick()
  expect(login().props['aria-checked']).toBe(true)
  expect(login().props.disabled).toBe(true)
  expect(login().props['aria-busy']).toBe(true)
  expect(indicator().props.disabled).toBe(false)
  expect(indicator().props.value).toBe('pill')
  await login().props.onClick()
  expect(write).toHaveBeenCalledTimes(1)
  saved.reject(new Error('save failed'))
  await pending
  expect(login().props['aria-checked']).toBe(false)
  expect(login().props.disabled).toBe(false)
  expect(indicator().props.value).toBe('pill')
  expect(retryToast).toHaveBeenCalledTimes(1)
})

it.each([false, true])('AI app toggles save independently without overwriting siblings (failure: %s)', async fail => {
  const read = deferred(), changes = deferred()
  const initial = { enabled: true, changes: false, clients: [], command: 'sample-command' }
  vi.stubGlobal('window', { yogurt: { os: 'darwin', capabilities: {}, mcp: {
    set: vi.fn(async () => { await read.promise; return { ...initial, enabled: false } }),
    setChanges: vi.fn(async () => { await changes.promise; return { ...initial, changes: true } }),
  } } })
  const settings = host(() => Settings({ focus: 'connections' }), [{}, 'notDetermined', {}])
  const component = elements(settings()).find(e => typeof e.type === 'function' && e.type.name === 'AiApps')!
  const appState = [initial]
  const apps = host(() => (component.type as Function)(component.props), appState)
  const find = (id: string) => elements(apps()).find(e => e.props['data-testid'] === id)!
  const readToggle = host(() => SettingsToggle(find('ai-apps-toggle').props as any))
  const changesToggle = host(() => SettingsToggle(find('ai-apps-changes-toggle').props as any))
  const changing = changesToggle().props.onClick()
  expect(changesToggle().props['aria-checked']).toBe(true)
  expect(readToggle().props.disabled).toBe(false)
  expect(readToggle().props['aria-checked']).toBe(true)
  const reading = readToggle().props.onClick()
  changes.resolve(); await changing
  expect(changesToggle().props['aria-checked']).toBe(true)
  if (fail) read.reject(new Error('save failed')); else read.resolve()
  await reading
  expect(readToggle().props['aria-checked']).toBe(fail)
  expect(appState[0].changes).toBe(true)
  expect(retryToast).toHaveBeenCalledTimes(fail ? 1 : 0)
})

it('the Dictation sound switch uses its visible label and saves only the sound preference', async () => {
  const initial = { on: false, playSounds: true, available: true, shortcut: 'F8', canPaste: true }
  const set = vi.fn(async (patch: { playSounds: boolean }) => ({ ...initial, ...patch }))
  vi.stubGlobal('window', { yogurt: { platform: 'darwin', dictation: { set } } })
  const settings = host(DictationSettings, [initial, []])
  const find = () => elements(settings()).find(e => e.props['data-testid'] === 'dictation-sounds')!
  const toggle = host(() => SettingsToggle(find().props as any))
  expect(find().type).toBe(SettingsToggle)
  const label = elements(settings()).find(e => e.props.id === toggle().props['aria-labelledby'])
  expect(label?.props.children).toBe('Play sounds')
  expect(toggle().props.role).toBe('switch')
  expect(toggle().props['aria-checked']).toBe(true)
  await toggle().props.onClick()
  expect(set).toHaveBeenCalledExactlyOnceWith({ playSounds: false })
  expect(toggle().props['aria-checked']).toBe(false)
})

it('Dictation shows only its switch while off: the shortcut and the rest fold away until it is on', () => {
  for (const on of [false, true]) {
    const initial = { on, playSounds: true, available: true, shortcut: 'F8', canPaste: true }
    vi.stubGlobal('window', { yogurt: { platform: 'darwin', dictation: { set: vi.fn() } } })
    const all = elements(host(DictationSettings, [initial, []])())
    const more = all.filter(e => e.props.className === 'accordion dictation-more')
    expect(more.length).toBeGreaterThan(0)
    for (const m of more) { expect(m.props['data-open']).toBe(on); expect(m.props.inert).toBe(!on) }
    const inside = more.flatMap(m => elements(m))
    expect(inside.some(e => e.props['data-testid'] === 'dictation-shortcut')).toBe(true)
  }
})

it('explains that words stay on the clipboard with either Accessibility choice', () => {
  vi.stubGlobal('window', { yogurt: { platform: 'darwin' } })
  const settings = host(DictationSettings, [{ on: true, available: true, canPaste: false, playSounds: true, shortcut: 'F8' }, []])
  const card = elements(settings()).find(e => e.props.id === 'dictation-permission-why')
  expect(card?.props.children).toContain('Your words stay on the clipboard either way')
  expect(card?.props.children).toContain('Yogurt skips fields that macOS marks as secure.')
})

it('keeps the Fn permission hint in the layout when focus moves to another setting', () => {
  vi.stubGlobal('window', { yogurt: { platform: 'darwin' } })
  const settings = host(DictationSettings, [{ on: true, available: true, canPaste: false, shortcut: 'F8' }, []])
  const row = elements(settings()).find(e => e.props.className === 'settings-row' && e.props.onFocus)!
  const hint = () => elements(settings()).find(e => e.props.inert !== undefined && !String(e.props.className).includes('accordion') &&
    elements(e.props.children).some(child => child.props.children === 'Allow Accessibility to use Fn.'))

  row.props.onFocus()
  expect(hint()?.props.inert).toBe(false)
  row.props.onBlur({ currentTarget: { contains: () => false }, relatedTarget: null })
  expect(hint()?.props).toMatchObject({ className: 'invisible', inert: true })
})

it('uses the approved dictation label and keeps the missing-shortcut suffix until a shortcut is set', () => {
  vi.stubGlobal('window', { yogurt: { platform: 'darwin' } })
  for (const shortcut of ['', 'F8']) {
    const settings = host(DictationSettings, [{ on: true, available: true, canPaste: true, shortcut }, []])
    const nodes = elements(settings())
    const toggle = nodes.find(e => e.props['data-testid'] === 'dictation-toggle')!
    expect(toggle.props['aria-label']).toBe('Type with your voice')
    expect(nodes.some(e => e.props.children === toggle.props['aria-label'])).toBe(true)
    const description = nodes.find(e => Array.isArray(e.props.children) && e.props.children.includes(
      'Works wherever you can type, with the shortcut below. Speech is processed on this computer.'))!
    expect(description.props.children.includes('No shortcut set.')).toBe(!shortcut)
  }
})

it('the Recent Copy button requests the complete saved dictation by ID even with capture off', async () => {
  const item = { id: 'long-fixture', text: 'A fictional paragraph.\n'.repeat(260), ms: 120000, at: 1 }
  const copy = vi.fn().mockResolvedValue(true)
  vi.stubGlobal('window', { yogurt: { platform: 'darwin', dictation: { copy } } })
  const settings = host(DictationSettings, [{ on: false, available: true, canPaste: false, shortcut: '' }, [item]])
  expect(item.text.length).toBeGreaterThan(5_000)
  const button = () => elements(settings()).find(e => e.props['aria-label'] === 'Copy')!
  const originalIcon = button().props.children.type
  vi.useFakeTimers()
  try {
    button().props.onClick()
    await Promise.resolve()
    expect(copy).toHaveBeenCalledExactlyOnceWith(item.id)
    expect(button().props.children.type).not.toBe(originalIcon)
    await vi.runAllTimersAsync()
    expect(button().props.children.type).toBe(originalIcon)
  } finally { vi.useRealTimers() }
})
