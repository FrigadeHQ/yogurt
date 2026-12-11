import { afterEach, expect, it, vi } from 'vitest'
import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { Settings } from '../src/renderer/src/screens/Settings'
import { SettingsToggle } from '../src/renderer/src/components/SettingsToggle'
import { ShortcutSetting } from '../src/renderer/src/components/ShortcutSetting'
import { RecordingShortcutSetting } from '../src/renderer/src/components/RecordingShortcutSetting'
import { MicShortcutSetting } from '../src/renderer/src/components/MicShortcutSetting'
import { DictationSettings } from '../src/renderer/src/components/DictationSettings'
import { Jargon } from '../src/renderer/src/components/Jargon'
import { TurnOn } from '../src/renderer/src/components/TurnOn'
import { DEFAULT_SHORTCUT, DICTATION_SHORTCUTS, type Dictation } from '../src/shared/dictation'

// Exercise the real component handlers with persistent hook state, without a browser.
const hooks = vi.hoisted(() => ({ cells: [] as unknown[], index: 0, effects: undefined as (() => void | (() => void))[] | undefined }))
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
  useEffect: (fn: () => void | (() => void)) => { hooks.effects?.push(fn) }, useLayoutEffect: () => {},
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

function dictationSettingsHost(cells: unknown[] = []) {
  const render = host(DictationSettings, cells), pickerCells: unknown[] = []
  return () => {
    const tree = render()
    const picker = elements(tree).find(e => e.type === ShortcutSetting)
    return [tree, picker && host(() => ShortcutSetting(picker.props as Parameters<typeof ShortcutSetting>[0]), pickerCells)()]
  }
}

const deferred = () => {
  let resolve!: () => void, reject!: (error: Error) => void
  const promise = new Promise<void>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
afterEach(() => { hooks.effects = undefined; vi.unstubAllGlobals(); vi.clearAllMocks() })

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
  const initial = { on: true, playSounds: true, available: true, shortcut: 'F8', canPaste: true }
  const set = vi.fn(async (patch: { playSounds: boolean }) => ({ ...initial, ...patch }))
  vi.stubGlobal('window', { yogurt: { platform: 'darwin', dictation: { set } } })
  const settings = dictationSettingsHost([initial, []])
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

it('explains the missing permission in the automatic paste row', () => {
  vi.stubGlobal('window', { yogurt: { platform: 'darwin' } })
  const settings = dictationSettingsHost([{ on: true, available: true, canPaste: false, playSounds: true, shortcut: 'F8' }, []])
  const description = elements(settings()).find(e => e.props.id === 'dictation-paste-description')
  expect(description?.props.children).toBe('Allow Accessibility to paste into other apps.')
  expect(elements(settings()).find(e => e.props['data-testid'] === 'dictation-allow-paste')?.props.disabled).toBe(false)
})

function dictationHost(platform = 'darwin', shortcut = DEFAULT_SHORTCUT, on = true, history: Dictation[] = []) {
  let saved = { on, shortcut, playSounds: true, pasteAutomatically: true, restoreClipboard: false, available: platform !== 'linux', canPaste: true, taken: false }
  const set = vi.fn(async patch => (saved = { ...saved, ...patch }))
  const clear = vi.fn(async () => []), remove = vi.fn(async () => [])
  vi.stubGlobal('window', { yogurt: { platform, dictation: { set, clear, remove } } })
  const render = dictationSettingsHost([saved, history])
  const nodes = () => elements(render())
  const find = (id: string) => nodes().find(e => e.props['data-testid'] === id)!
  const focus = vi.fn()
  if (platform !== 'linux') find('dictation-shortcut').props.ref.current = { focus }
  const open = () => find('dictation-shortcut').props.onClick({ currentTarget: { focus }, detail: 0 })
  const choices = () => nodes().filter(e => e.props.role === 'menuitemradio')
  return { nodes, find, set, clear, remove, focus, open, choices }
}

it.each([
  ['darwin', ['Fn', 'RightOption', 'RightCommand', DEFAULT_SHORTCUT], ['Fn', 'Right ⌥', 'Right ⌘', '⌘⇧ Space']],
  ['win32', [DEFAULT_SHORTCUT], ['Ctrl+Shift+Space']],
] as const)('offers only the recommended shortcuts for %s, with the current one checked', (platform, values, labels) => {
  expect(DICTATION_SHORTCUTS[platform]).toEqual(values)
  const ui = dictationHost(platform)
  ui.open()
  expect(ui.choices().map(e => e.props.children[0].props.children)).toEqual(labels)
  expect(ui.choices().filter(e => e.props['aria-checked']).map(e => e.key)).toEqual([DEFAULT_SHORTCUT])
  expect(ui.nodes().filter(e => e.props.role?.startsWith('menuitem')).at(-1)?.props.children).toBe('Define your own…')
})

it('leaves Linux unavailable without a shortcut menu', () => {
  const ui = dictationHost('linux')
  expect(DICTATION_SHORTCUTS.linux).toBeUndefined()
  expect(ui.find('dictation-unavailable')).toBeDefined()
  expect(ui.find('dictation-shortcut')).toBeUndefined()
})

it.each(['darwin', 'win32'].flatMap(platform => (['mic', 'recording', 'open'] as const).map(kind => [platform, kind] as const)))('starts the %s %s picker empty, saves custom keys, and clears them', (platform, kind) => {
  vi.stubGlobal('window', { yogurt: { platform } })
  let shortcut = ''
  const onChange = vi.fn((keys: string) => { shortcut = keys })
  const render = host(() => ShortcutSetting({ kind, s: { shortcut, taken: false }, onChange }))
  const nodes = () => elements(render())
  const button = () => nodes().find(e => e.props['data-testid'] === `${kind}-shortcut`)!
  const open = () => button().props.onClick({ currentTarget: { focus: vi.fn() }, detail: 0 })
  expect(button().props.disabled).toBe(false)
  expect(button().props.children[0]).toBe('No shortcut set.')
  expect(nodes().some(e => e.props.children === { mic: 'Mute microphone', recording: 'Start or stop recording', open: 'Open Yogurt' }[kind])).toBe(true)
  open()
  expect(nodes().filter(e => e.props.role === 'menuitemradio')).toEqual([])
  nodes().find(e => e.props.role === 'menuitem')!.props.onClick()
  const press = (overrides: object) => button().props.onKeyDownCapture({
    key: 'm', code: 'KeyM', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false,
    getModifierState: () => false, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...overrides,
  })
  press({})
  expect(onChange).not.toHaveBeenCalled()
  press({ metaKey: platform === 'darwin', ctrlKey: platform === 'win32', shiftKey: true })
  expect(onChange).toHaveBeenCalledExactlyOnceWith('CommandOrControl+Shift+M')
  expect(button().props.children[0].props.children).toBe(platform === 'darwin' ? '⌘⇧M' : 'Ctrl+Shift+M')
  nodes().find(e => e.props['aria-label'] === 'Clear shortcut')!.props.onClick()
  expect(onChange).toHaveBeenLastCalledWith('')
  expect(button().props.children[0]).toBe('No shortcut set.')
})

it.each(['dictation', 'mic', 'recording', 'open'] as const)('suspends all global shortcuts while the %s picker learns keys, then restores them', kind => {
  const dictation = { pick: vi.fn(), onFnPicked: vi.fn(() => vi.fn()) }, micShortcut = { pick: vi.fn() }, recordingShortcut = { pick: vi.fn() }, openShortcut = { pick: vi.fn() }
  vi.stubGlobal('window', { yogurt: { platform: 'win32', dictation, micShortcut, recordingShortcut, openShortcut }, addEventListener: vi.fn(), removeEventListener: vi.fn() })
  const render = host(() => ShortcutSetting({ kind, s: { on: true, shortcut: '', taken: false }, onChange: vi.fn() }))
  elements(render()).find(e => e.props['data-testid'] === `${kind}-shortcut`)!.props.onClick({ currentTarget: { focus: vi.fn() }, detail: 0 })
  elements(render()).find(e => e.props.role === 'menuitem')!.props.onClick()
  hooks.effects = []
  render()
  const cleanups = hooks.effects.map(fn => fn())
  expect(dictation.pick).toHaveBeenCalledExactlyOnceWith(true)
  expect(micShortcut.pick).toHaveBeenCalledExactlyOnceWith(true)
  expect(recordingShortcut.pick).toHaveBeenCalledExactlyOnceWith(true)
  expect(openShortcut.pick).toHaveBeenCalledExactlyOnceWith(true)
  for (const cleanup of cleanups) cleanup?.()
  expect(dictation.pick).toHaveBeenLastCalledWith(false)
  expect(micShortcut.pick).toHaveBeenLastCalledWith(false)
  expect(recordingShortcut.pick).toHaveBeenLastCalledWith(false)
  expect(openShortcut.pick).toHaveBeenLastCalledWith(false)
})

it('explains the unavailable microphone shortcut without a picker on Linux', () => {
  const render = host(MicShortcutSetting, [{ shortcut: '', taken: false, available: false }])
  const nodes = elements(render())
  expect(nodes.some(e => e.props.children === 'Global shortcuts are not available on Linux.')).toBe(true)
  expect(nodes.some(e => e.type === ShortcutSetting)).toBe(false)
})

it.each(DICTATION_SHORTCUTS.darwin)('saves the %s preset through the existing settings API and returns focus', async shortcut => {
  const ui = dictationHost()
  ui.open()
  ui.choices().find(e => e.key === shortcut)!.props.onClick()
  await Promise.resolve()
  expect(ui.set).toHaveBeenCalledExactlyOnceWith({ shortcut })
  expect(ui.focus).toHaveBeenCalled()
  expect(ui.find('dictation-shortcut').props['aria-expanded']).toBe(false)
  ui.open()
  expect(ui.choices().find(e => e.key === shortcut)?.props['aria-checked']).toBe(true)
})

it('opens the existing recorder and shows its custom shortcut once, checked above Define your own', async () => {
  const ui = dictationHost()
  ui.open()
  ui.nodes().find(e => e.props.role === 'menuitem')!.props.onClick()
  expect(ui.find('dictation-shortcut').props['aria-pressed']).toBe(true)
  ui.find('dictation-shortcut').props.onKeyDownCapture({
    key: 'k', code: 'KeyK', metaKey: true, altKey: true, ctrlKey: false, shiftKey: false,
    getModifierState: () => false, preventDefault: vi.fn(), stopPropagation: vi.fn(),
  })
  await Promise.resolve()
  expect(ui.set).toHaveBeenCalledExactlyOnceWith({ shortcut: 'CommandOrControl+Alt+K' })
  ui.open()
  expect(ui.choices()).toHaveLength(5)
  expect(ui.choices().at(-1)?.props['aria-checked']).toBe(true)
  expect(ui.choices().at(-1)?.props.children[0].props.children).toBe('⌘⌥K')
})

it('closes the menu on Escape without saving and returns focus to the shortcut', () => {
  const ui = dictationHost()
  ui.open()
  const stopPropagation = vi.fn()
  ui.find('dictation-shortcut-menu').props.onKeyDown({ key: 'Escape', preventDefault: vi.fn(), stopPropagation })
  expect(ui.find('dictation-shortcut').props['aria-expanded']).toBe(false)
  expect(ui.focus).toHaveBeenCalled()
  expect(stopPropagation).toHaveBeenCalled()
  expect(ui.set).not.toHaveBeenCalled()
})

it('moves through every menu choice with arrows, Home and End', () => {
  const ui = dictationHost()
  ui.open()
  const rows: { focus(): void }[] = []
  const doc = { activeElement: undefined as unknown }
  for (let i = 0; i < 5; i++) rows.push({ focus: () => { doc.activeElement = rows[i] } })
  vi.stubGlobal('document', doc)
  ui.nodes().find(e => e.props.className === 'relative flex-none')!.props.ref.current = { querySelectorAll: () => rows }
  doc.activeElement = rows[3]
  for (const [key, expected] of [['ArrowDown', 4], ['ArrowDown', 0], ['ArrowUp', 4], ['Home', 0], ['End', 4]] as const) {
    ui.find('dictation-shortcut-menu').props.onKeyDown({ key, preventDefault: vi.fn(), stopPropagation: vi.fn() })
    expect(doc.activeElement).toBe(rows[expected])
  }
})

it('shows a saved shortcut conflict returned by the existing settings API', async () => {
  const ui = dictationHost()
  ui.set.mockResolvedValueOnce({ on: true, shortcut: DEFAULT_SHORTCUT, taken: true, playSounds: true, available: true, canPaste: true })
  ui.open()
  ui.choices().find(e => e.key === DEFAULT_SHORTCUT)!.props.onClick()
  await Promise.resolve()
  expect(ui.find('dictation-shortcut-hint').props.children).toBe('This shortcut is already in use. Pick a different one.')
})

it.each([{ history: [] }, { history: [{ id: 'example', text: 'A fictional dictation.', at: 1, ms: 1000 }] }])('keeps the page and history when turned off, disabling only dependent controls ($history)', async ({ history }) => {
  const ui = dictationHost('darwin', DEFAULT_SHORTCUT, true, history)
  await ui.find('dictation-toggle').props.onClick()
  expect(ui.find('dictation-shortcut').props.disabled).toBe(true)
  expect(ui.find('dictation-sounds').props.disabled).toBe(true)
  expect(ui.nodes().find(e => e.props['aria-label'] === 'Clear shortcut')?.props.disabled).toBe(true)
  expect(ui.find('dictation-history')).toBeDefined()
  expect(ui.nodes().find(e => e.type === Jargon)).toBeDefined()
  ui.open()
  expect(ui.find('dictation-shortcut-menu')).toBeUndefined()
  if (history.length) {
    ui.find('dictation-clear').props.onClick()
    await Promise.resolve()
    expect(ui.clear).toHaveBeenCalledOnce()
    expect(ui.find('dictation-history')).toBeDefined()
    expect(ui.find('dictation-item')).toBeUndefined()
  }
  expect(ui.nodes().some(e => e.props.children === 'What you dictate shows up here, so you can copy it again.')).toBe(true)
})

it('keeps the Fn permission hint in the layout when focus moves to another setting', () => {
  vi.stubGlobal('window', { yogurt: { platform: 'darwin' } })
  const settings = dictationSettingsHost([{ on: true, available: true, canPaste: false, shortcut: 'F8' }, []])
  const row = elements(settings()).find(e => e.props.className === 'settings-row' && e.props.onFocus)!
  const hint = () => elements(settings()).find(e => e.props.inert !== undefined &&
    elements(e.props.children).some(child => child.props.children === 'Allow Accessibility to use Fn.'))

  row.props.onFocus()
  expect(hint()?.props.inert).toBe(false)
  row.props.onBlur({ currentTarget: { contains: () => false }, relatedTarget: null })
  expect(hint()?.props).toMatchObject({ className: 'invisible', inert: true })
})

it('uses the approved dictation label and keeps the missing-shortcut suffix until a shortcut is set', () => {
  vi.stubGlobal('window', { yogurt: { platform: 'darwin' } })
  for (const shortcut of ['', 'F8']) {
    const settings = dictationSettingsHost([{ on: true, available: true, canPaste: true, shortcut }, []])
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
  const settings = dictationSettingsHost([{ on: false, available: true, canPaste: false, shortcut: '' }, [item]])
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

it.each(['darwin', 'win32'])('saves the two paste toggles independently on %s', async platform => {
  const ui = dictationHost(platform)
  for (const [id, label, patch, checked] of [
    ['dictation-restore-clipboard', 'Restore clipboard', { restoreClipboard: true }, false],
    ['dictation-auto-paste', 'Paste automatically', { pasteAutomatically: false }, true],
  ] as const) {
    const toggle = host(() => SettingsToggle(ui.find(id).props as any))
    expect(ui.find(id).type).toBe(SettingsToggle)
    expect(toggle().props).toMatchObject({ role: 'switch', 'aria-checked': checked, disabled: false })
    expect(ui.nodes().find(e => e.props.id === toggle().props['aria-labelledby'])?.props.children).toBe(label)
    expect(ui.nodes().find(e => e.props.id === toggle().props['aria-describedby'])?.props.children).toBeTypeOf('string')
    await toggle().props.onClick()
    expect(ui.set).toHaveBeenLastCalledWith(patch)
    expect(toggle().props['aria-checked']).toBe(!checked)
  }
  expect(ui.find('dictation-restore-clipboard').props).toMatchObject({ disabled: true, 'aria-checked': true })
  expect(ui.find('dictation-allow-paste')).toBeUndefined()
})

it.each([
  [false, true, true], [true, false, true], [true, true, false],
] as const)('disables restore with dictation=%s, auto paste=%s, permission=%s', (on, pasteAutomatically, canPaste) => {
  const initial = { on, pasteAutomatically, canPaste, restoreClipboard: true, available: true, shortcut: 'F8' }
  vi.stubGlobal('window', { yogurt: { platform: 'darwin' } })
  const render = dictationSettingsHost([initial, []])
  const nodes = elements(render())
  expect(nodes.find(e => e.props['data-testid'] === 'dictation-restore-clipboard')?.props).toMatchObject({ disabled: true, 'aria-checked': true })
  expect(nodes.find(e => e.props['data-testid'] === 'dictation-auto-paste')?.props.disabled).toBe(!on)
  expect(nodes.find(e => e.props['data-testid'] === 'dictation-history')).toBeDefined()
})

it('requests Accessibility only through the existing explicit Allow action, then refreshes the row', async () => {
  const initial = { on: true, pasteAutomatically: true, restoreClipboard: false, canPaste: false, available: true, shortcut: 'F8', pasteDeferred: true }
  const pasteExplanation = vi.fn(async () => initial), allowPaste = vi.fn(async () => true)
  const settings = vi.fn(async () => ({ ...initial, canPaste: true }))
  vi.stubGlobal('window', { yogurt: { platform: 'darwin', dictation: { pasteExplanation, allowPaste, settings } } })
  const render = dictationSettingsHost([initial, []])
  const find = (id: string) => elements(render()).find(e => e.props['data-testid'] === id)
  expect(allowPaste).not.toHaveBeenCalled()
  await find('dictation-allow-paste')!.props.onClick()
  expect(pasteExplanation).toHaveBeenCalledExactlyOnceWith(true)
  expect(allowPaste).toHaveBeenCalledOnce()
  expect(settings).toHaveBeenCalledOnce()
  expect(find('dictation-allow-paste')).toBeUndefined()
  expect(find('dictation-restore-clipboard')?.props.disabled).toBe(false)
})


it('omits the recording shortcut on Linux', () => {
  expect(host(RecordingShortcutSetting, [{ shortcut: '', taken: false, available: false }])()).toBeNull()
})

it.each(['dictation', 'mic', 'recording'] as const)('uses the same taken-key message for %s', kind => {
  vi.stubGlobal('window', { yogurt: { platform: 'win32' } })
  const nodes = elements(host(() => ShortcutSetting({ kind, s: { on: true, shortcut: 'F9', taken: true }, onChange: vi.fn() }))())
  expect(nodes.find(e => e.props['data-testid'] === `${kind}-shortcut-hint`)?.props.children).toBe('This shortcut is already in use. Pick a different one.')
})

it('refuses common and system keys in the recording picker without saving', () => {
  vi.stubGlobal('window', { yogurt: { platform: 'darwin' } })
  const onChange = vi.fn(), render = host(() => ShortcutSetting({ kind: 'recording', s: { shortcut: '', taken: false }, onChange }))
  const nodes = () => elements(render()), button = () => nodes().find(e => e.props['data-testid'] === 'recording-shortcut')!
  button().props.onClick({ currentTarget: { focus: vi.fn() }, detail: 0 })
  nodes().find(e => e.props.role === 'menuitem')!.props.onClick()
  for (const overrides of [{ key: 'c', code: 'KeyC', shiftKey: false }, { key: '4', code: 'Digit4', shiftKey: true }]) {
    button().props.onKeyDownCapture({ metaKey: true, ctrlKey: false, altKey: false, getModifierState: () => false, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...overrides })
    expect(onChange).not.toHaveBeenCalled()
    expect(nodes().some(e => e.props.children === 'That key can’t be used. Try another shortcut.')).toBe(true)
  }
})

it.each(['darwin', 'win32', 'linux'])('offers hiding Yogurt from screen sharing in General, off by default, except on Linux (%s)', async platform => {
  const write = vi.fn(async () => {})
  vi.stubGlobal('window', { yogurt: { os: platform, platform, capabilities: {}, settings: { setHideWhenSharing: write } } })
  const settings = host(() => Settings({}), [{}, 'notDetermined', { showInMenuBar: true, recordingIndicator: 'pill', hideWhenSharing: false }])
  const find = () => elements(settings()).find(e => e.props['data-testid'] === 'hide-when-sharing-toggle')
  if (platform === 'linux') { expect(find()).toBeUndefined(); return }
  const toggle = host(() => SettingsToggle(find()!.props as any))
  expect(toggle().props['aria-checked']).toBe(false)
  expect(elements(settings()).find(e => e.props.htmlFor === find()!.props.id)?.props.children).toBe('Hide Yogurt from screen shares during calls')
  // it says what counts as a call, that screenshots outside calls show Yogurt, and that the icon steps aside, in this computer's words
  expect(elements(settings()).find(e => e.props.id === toggle().props['aria-describedby'])?.props.children)
    .toBe(`Works while a call app is using your mic or Yogurt is recording. The ${platform === 'darwin' ? 'menu bar' : 'notification area'} icon hides then too. Screenshots and screen recordings outside calls still show Yogurt.`)
  await toggle().props.onClick()
  expect(write).toHaveBeenCalledExactlyOnceWith(true)
  expect(toggle().props['aria-checked']).toBe(true)
})

it('offers muting other apps on a Mac only, on only with call audio, which only its own button asks for', async () => {
  const initial = { on: true, playSounds: true, available: true, shortcut: 'F8', canPaste: true, muteOthers: true }
  const set = vi.fn(async (patch: object) => ({ ...initial, ...patch }))
  vi.stubGlobal('window', { yogurt: { platform: 'win32', dictation: { set } } })
  expect(elements(dictationSettingsHost([initial, []])()).some(e => e.props['data-testid'] === 'dictation-mute')).toBe(false)
  vi.stubGlobal('window', { yogurt: { platform: 'darwin', dictation: { set } } })
  const settings = dictationSettingsHost([initial, [], undefined, undefined, 'denied'])
  const find = (id: string) => elements(settings()).find(e => e.props['data-testid'] === id || e.props.id === id)
  // without call audio it stays off and says why; Yogurt's words come first, the Mac's prompt only from the button
  expect(find('dictation-mute')!.props).toMatchObject({ disabled: true, 'aria-checked': false })
  expect(find('dictation-mute-label')!.props.children).toBe('Mute other audio while dictating')
  expect(find('dictation-mute-description')!.props.children).toBe('Yogurt needs call audio access to mute other apps. Nothing is recorded.')
  const allow = elements(settings()).find(e => e.type === TurnOn)!
  expect(allow.props).toMatchObject({ kind: 'systemAudio', status: 'denied', label: 'Turn on call audio' })
  allow.props.onOn()
  await vi.waitFor(() => expect(find('dictation-mute')!.props).toMatchObject({ disabled: false, 'aria-checked': true }))
  expect(set).toHaveBeenCalledExactlyOnceWith({ muteOthers: true })
  expect(elements(settings()).some(e => e.type === TurnOn)).toBe(false)
  expect(find('dictation-mute-description')!.props.children).toBe("Other apps stay silent until you stop, so a call can't distract you or get into your words.")
  const toggle = host(() => SettingsToggle(find('dictation-mute')!.props as any))
  await toggle().props.onClick()
  expect(set).toHaveBeenLastCalledWith({ muteOthers: false })
  expect(toggle().props['aria-checked']).toBe(false)
})

it('offers Neither on a Mac and says how to get back to Yogurt and quit only when it is chosen', async () => {
  const write = vi.fn(async () => {}), get = vi.fn(async () => ({ showInMenuBar: false, recordingIndicator: 'pill', appVisibility: 'none' }))
  vi.stubGlobal('window', { yogurt: { os: 'darwin', platform: 'darwin', capabilities: {}, settings: { setAppVisibility: write, get } } })
  const cells: unknown[] = [{}, 'notDetermined', { showInMenuBar: true, recordingIndicator: 'pill', appVisibility: 'both' }]
  const settings = host(() => Settings({}), cells)
  const select = () => elements(settings()).find(e => e.props['data-testid'] === 'settings-visibility')!
  const description = () => elements(settings()).find(e => e.props['data-testid'] === 'settings-visibility-description')
  expect(elements(select().props.children).map(o => [o.props.value, o.props.children])).toEqual([
    ['both', 'Menu bar and Dock'], ['menu-bar', 'Menu bar only'], ['dock', 'Dock only'], ['none', 'Neither']])
  expect(description()).toBeUndefined()
  expect(select().props['aria-describedby']).toBeUndefined()
  select().props.onChange({ target: { value: 'none' } })
  await vi.waitFor(() => expect(get).toHaveBeenCalled())
  await new Promise(resolve => setTimeout(resolve))
  expect(write).toHaveBeenCalledExactlyOnceWith('none')
  expect(select().props.value).toBe('none')
  expect(select().props['aria-describedby']).toBe(description()!.props.id)
  expect(description()!.props.children).toBe('To bring Yogurt back, open it from Spotlight or Applications, or use the Open Yogurt shortcut in Recording & notes. To quit, press ⌘Q in its window.')
})
