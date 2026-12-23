import { afterEach, expect, it, vi } from 'vitest'
import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { Popover } from '@base-ui/react/popover'
import { Settings } from '../src/renderer/src/screens/Settings'
import { AppIconPicker } from '../src/renderer/src/components/AppIconPicker'
import { setLanguage } from '../src/shared/i18n'
import { SettingsToggle } from '../src/renderer/src/components/SettingsToggle'
import { SettingsSelect } from '../src/renderer/src/components/SettingsKit'
import { ShortcutSetting } from '../src/renderer/src/components/ShortcutSetting'
import { RecordingShortcutSetting } from '../src/renderer/src/components/RecordingShortcutSetting'
import { MicShortcutSetting } from '../src/renderer/src/components/MicShortcutSetting'
import { DictationSettings } from '../src/renderer/src/components/DictationSettings'
import { SettingsInfo } from '../src/renderer/src/components/SettingsKit'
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
  useId: () => 'settings-info-test',
  useCallback: (fn: unknown) => fn,
  useEffect: (fn: () => void | (() => void)) => { hooks.effects?.push(fn) }, useLayoutEffect: () => {},
}))
vi.mock('../src/renderer/src/useScrollMemory', () => ({ useScrollMemory: () => ({ current: null }), rememberedScroll: () => 0 }))
vi.mock('../src/renderer/src/components/TrashToast', () => ({ toasts: { close: vi.fn(), add: vi.fn() }, retryToast: vi.fn() }))
import { retryToast, toasts } from '../src/renderer/src/components/TrashToast'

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

function dictationSettingsHost(cells: unknown[] = [], page: 'main' | 'options' = 'main') {
  const render = host(() => DictationSettings({ page }), cells), pickerCells: unknown[] = []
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
afterEach(() => { setLanguage('en'); hooks.effects = undefined; vi.unstubAllGlobals(); vi.clearAllMocks() })

it('clicking one setting leaves sibling toggles enabled and preserves their saved state', async () => {
  const saved = deferred(), write = vi.fn(() => saved.promise)
  vi.stubGlobal('window', { yogurt: { os: 'darwin', capabilities: {}, settings: { setOpenAtLogin: write } } })
  const settings = host(() => Settings({ focus: 'general/app-behavior' }), [{}, 'notDetermined', { openAtLogin: false, showInMenuBar: true, recordingIndicator: 'pill' }])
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
  const settings = host(() => Settings({ focus: 'connections/ai-apps' }), [{}, 'notDetermined', {}])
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
  const settings = dictationSettingsHost([initial, []], 'options')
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
  const settings = dictationSettingsHost([{ on: true, available: true, canPaste: false, playSounds: true, shortcut: 'F8' }, []], 'options')
  const description = elements(settings()).find(e => e.props.id === 'dictation-paste-description')
  expect(description?.props.children).toBe('Allow Accessibility to paste into other apps.')
  expect(elements(settings()).find(e => e.props['data-testid'] === 'dictation-allow-paste')?.props.disabled).toBe(false)
})

function shortcutHost(kind: 'dictation' | 'mic' | 'recording' | 'open' = 'dictation', platform = 'darwin', shortcut = DEFAULT_SHORTCUT, onboarding = false) {
  const api = { dictation: { pick: vi.fn(), onFnPicked: vi.fn((_listener: (valid: boolean) => void) => vi.fn()), fnSystemAction: vi.fn(async (): Promise<boolean | null> => false), openKeyboardSettings: vi.fn(async () => {}) }, micShortcut: { pick: vi.fn() }, recordingShortcut: { pick: vi.fn() }, openShortcut: { pick: vi.fn() } }
  const openPermission = vi.fn(async (_kind: string) => {})
  vi.stubGlobal('window', { yogurt: { platform, ...api, permissions: { open: openPermission } }, addEventListener: vi.fn(), removeEventListener: vi.fn() })
  let saved = { on: true, canPaste: true, shortcut, taken: false }
  const onChange = vi.fn(async (shortcut: string): Promise<typeof saved> => (saved = { ...saved, shortcut, taken: false }))
  const render = host(() => ShortcutSetting({ kind, s: saved, onChange, onboarding }))
  const nodes = () => elements(render())
  const find = (id: string) => nodes().find(e => e.props['data-testid'] === `${kind}-${id}`)!
  const root = () => nodes().find(e => e.type === Popover.Root)!
  const isRecording = () => root().props.open
  const open = () => root().props.onOpenChange(true, { reason: 'trigger-press' })
  const close = (reason = 'outside-press') => root().props.onOpenChange(false, { reason })
  const event = (patch: object) => ({ key: 'm', code: 'KeyM', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, getModifierState: () => false, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...patch })
  const press = (patch: object = {}) => find('shortcut-recorder')?.props.onKeyDown(event(patch))
  const release = (patch: object = {}) => find('shortcut-recorder')?.props.onKeyUp(event(patch))
  const save = async () => { press({ key: 'Enter', code: 'Enter' }); await Promise.resolve() }
  const clear = async () => { press({ key: 'Backspace', code: 'Backspace' }); await Promise.resolve() }
  const choices = () => find('shortcut-presets').props.items.filter((item: { value: string }) => item.value !== 'custom')
  const select = async (value: string) => {
    if (isRecording()) close('focus-out')
    find('shortcut-presets').props.onOpenChange(true)
    find('shortcut-presets').props.onValueChange(value)
    find('shortcut-presets').props.onOpenChange(false)
    find('shortcut-presets').props.onClosed()
    await Promise.resolve()
  }
  const hint = () => find('shortcut-hint').props.children
  const cue = () => find('recorder-cue')?.props.children
  const keys = () => nodes().find(e => e.props.className === 'settings-shortcut-display')?.props.children.props.value
  return { nodes, find, isRecording, open, close, press, release, save, clear, onChange, choices, select, hint, cue, keys, api, openPermission,
    setSaved: (patch: Partial<typeof saved>) => { saved = { ...saved, ...patch } } }
}

it.each([true, false])('groups just the remaining Fn setup actions below the Mac shortcut (onboarding %s)', async onboarding => {
  const ui = shortcutHost('dictation', 'darwin', DEFAULT_SHORTCUT, onboarding)
  ui.setSaved({ canPaste: false })
  ui.api.dictation.fnSystemAction.mockResolvedValue(true)
  expect(ui.find('fn-info')).toBeUndefined()
  await ui.select('Fn')
  hooks.effects = []
  ui.nodes()
  const cleanups = hooks.effects.map(fn => fn())
  await Promise.resolve()
  const box = ui.find('fn-info')
  expect(elements(box).filter(el => el.props.role === 'link').map(el => el.props.children)).toEqual(['Accessibility', 'Keyboard settings'])
  for (const name of ['shortcut', 'shortcut-presets']) {
    expect(ui.find(name).props['aria-describedby']).toBe(`dictation-shortcut-hint ${box.props.id}`)
  }
  ui.find('accessibility-settings').props.onClick()
  expect(ui.openPermission).toHaveBeenCalledExactlyOnceWith('accessibility')
  ui.setSaved({ canPaste: true })
  expect(ui.find('accessibility-settings')).toBeUndefined()
  const link = ui.find('keyboard-settings')
  expect(link.props).toMatchObject({ role: 'link', children: 'Keyboard settings' })
  link.props.onClick()
  expect(ui.api.dictation.openKeyboardSettings).toHaveBeenCalledExactlyOnceWith()
  expect(ui.onChange).toHaveBeenCalledExactlyOnceWith('Fn')
  await ui.select('RightOption')
  expect(ui.find('fn-info')).toBeUndefined()
  expect(ui.find('shortcut').props['aria-describedby']).toBe('dictation-shortcut-hint')
  for (const cleanup of cleanups) cleanup?.()
})

it.each([true, false, null])('offers Keyboard settings when Fn may still have a system action (%s)', async action => {
  const ui = shortcutHost('dictation', 'darwin', 'Fn')
  ui.api.dictation.fnSystemAction.mockResolvedValue(action)
  hooks.effects = []
  ui.nodes()
  const cleanups = hooks.effects.map(fn => fn())
  await Promise.resolve()
  expect(!!ui.find('keyboard-settings')).toBe(action !== false)
  expect(!!ui.find('fn-info')).toBe(action !== false)
  ui.setSaved({ shortcut: DEFAULT_SHORTCUT })
  expect(ui.find('fn-info')).toBeUndefined()
  expect(ui.find('shortcut').props['aria-describedby']).toBe('dictation-shortcut-hint')
  for (const cleanup of cleanups) cleanup?.()
})

it.each(['dictation', 'mic', 'recording', 'open'] as const)('keeps %s conflict feedback separate from its normal description', kind => {
  const ui = shortcutHost(kind)
  const normal = ui.find('shortcut-hint').props.children
  expect(normal).toBeTypeOf('string')
  expect(normal).not.toContain('This shortcut is already in use.')
  expect(ui.find('shortcut').props['aria-describedby']).toBe(`${kind}-shortcut-hint`)
  expect(ui.find('shortcut').props['aria-errormessage']).toBeUndefined()
  ui.setSaved({ taken: true })
  expect(ui.find('shortcut-hint').props.children).toBe(normal)
  expect(ui.find('shortcut-error').props).toMatchObject({ id: `${kind}-shortcut-error`, role: 'status', 'aria-hidden': false, children: 'This shortcut is already in use. Pick a different one.' })
  expect(ui.find('shortcut-error').props.className).not.toContain('settings-description')
  expect(ui.find('shortcut').props['aria-describedby']).toBe(`${kind}-shortcut-hint`)
  expect(ui.find('shortcut').props['aria-errormessage']).toBe(`${kind}-shortcut-error`)
  ui.open()
  expect(ui.find('shortcut-error').props['aria-hidden']).toBe(true)
  expect(ui.find('shortcut').props['aria-errormessage']).toBeUndefined()
  expect(ui.find('shortcut-recorder').props['aria-describedby']).toBe(`${kind}-recorder-instructions`)
  expect(ui.find('shortcut-recorder').props['aria-errormessage']).toBe(`${kind}-recorder-cue`)
})

it('keeps the short mute description and puts the full guidance in Learn more', () => {
  const ui = shortcutHost('mic')
  expect(ui.find('shortcut-hint').props.children).toBe('Works while recording, from any app.')
  expect(ui.nodes().find(e => e.type === SettingsInfo)?.props.children).toBe('Works while recording, from any app. Choose keys your call app doesn’t use for mute; Yogurt receives them instead.')
})

it.each(['darwin', 'win32'])('keeps the recommended dictation choices on %s under the chevron', async platform => {
  const ui = shortcutHost('dictation', platform)
  expect(ui.find('shortcut-presets').type).toBe(SettingsSelect)
  expect(ui.choices().map((item: { value: string }) => item.value)).toEqual(DICTATION_SHORTCUTS[platform])
  expect(ui.find('shortcut-presets').props.value).toBe(DEFAULT_SHORTCUT)
  for (const choice of ui.choices()) {
    await ui.select(choice.value)
    expect(ui.onChange).toHaveBeenLastCalledWith(choice.value)
    expect(ui.isRecording()).toBe(false)
  }
})

it.each(['darwin', 'win32'].flatMap(platform => (['dictation', 'mic', 'recording', 'open'] as const).map(kind => [platform, kind] as const)))('records, confirms and clears %s %s in the popover', async (platform, kind) => {
  const ui = shortcutHost(kind, platform, '')
  ui.open()
  ui.press(); ui.release()
  expect(ui.onChange).not.toHaveBeenCalled()
  expect(ui.cue()).toBe(platform === 'darwin' ? 'Add one more modifier, like ⇧ or ⌥.' : 'Add one more modifier, like Shift or Alt.')
  ui.press({ metaKey: platform === 'darwin', ctrlKey: platform === 'win32', shiftKey: true })
  ui.release()
  expect(ui.onChange).not.toHaveBeenCalled()
  expect(ui.isRecording()).toBe(true)
  expect(ui.find('shortcut').props.children).toBe('Add shortcut')
  await ui.save()
  expect(ui.onChange).toHaveBeenCalledExactlyOnceWith('CommandOrControl+Shift+M')
  expect(ui.isRecording()).toBe(false)
  expect(ui.find('shortcut').props['aria-label']).toContain(platform === 'darwin' ? '⌘⇧M' : 'Ctrl+Shift+M')
  ui.open()
  await ui.clear()
  expect(ui.onChange).toHaveBeenLastCalledWith('')
  expect(ui.find('shortcut').props.children).toBe('Add shortcut')
  expect(ui.isRecording()).toBe(false)
})

it('keeps the trigger enabled, focuses the recorder and announces its keys and cues', () => {
  const ui = shortcutHost('recording', 'darwin', '')
  ui.open()
  const popup = ui.find('shortcut-recorder')
  expect(ui.find('shortcut').props).toMatchObject({ disabled: false, 'aria-pressed': true, children: 'Add shortcut' })
  expect(popup.props.initialFocus).toBe(popup.props.ref)
  expect(popup.props['aria-label']).toBe('Start or stop recording')
  expect(popup.props['aria-describedby']).toBe('recording-recorder-instructions recording-recorder-cue')
  expect(ui.find('recorder-cue').props['aria-live']).toBe('polite')
  expect(ui.nodes().find(e => e.props.id === 'recording-recorder-instructions')?.props.children).toBe('Press a shortcut. Esc cancels; Enter saves; Backspace clears.')
  ui.press({ key: 'Meta', code: 'MetaLeft', metaKey: true })
  expect(ui.keys()).toBe('⌘')
  expect(ui.find('shortcut').props.children).toBe('Add shortcut')
  ui.press({ key: 'Escape', code: 'Escape' })
  expect(ui.isRecording()).toBe(false)
  expect(ui.onChange).not.toHaveBeenCalled()
})

it.each(['Escape', 'outside-press', 'focus-out'])('discards the draft on %s and returns focus only when appropriate', action => {
  const ui = shortcutHost('recording'), trigger = { focus: vi.fn() }
  ui.find('shortcut').props.ref.current = trigger
  ui.open()
  const finalFocus = ui.find('shortcut-recorder').props.finalFocus
  ui.press({ metaKey: true, shiftKey: true }); ui.release()
  const stopPropagation = vi.fn()
  if (action === 'Escape') ui.press({ key: 'Escape', code: 'Escape', stopPropagation })
  else ui.close(action)
  expect(ui.isRecording()).toBe(false)
  expect(ui.find('shortcut').props.children.props.value).toBe('⌘⇧ Space')
  expect(ui.onChange).not.toHaveBeenCalled()
  expect(finalFocus()).toBe(action === 'Escape' ? trigger : false)
  if (action === 'Escape') expect(stopPropagation).toHaveBeenCalledOnce()
})

it('Enter confirms a released chord but never a lone modifier', async () => {
  const ui = shortcutHost('recording', 'darwin', '')
  ui.open()
  ui.press({ key: 'Meta', code: 'MetaLeft', metaKey: true })
  ui.release({ key: 'Meta', code: 'MetaLeft' })
  await ui.save()
  expect(ui.onChange).not.toHaveBeenCalled()
  expect(ui.cue()).toBe('Add one more modifier, like ⇧ or ⌥.')
  ui.press({ metaKey: true, shiftKey: true }); ui.release()
  await ui.save()
  expect(ui.onChange).toHaveBeenCalledExactlyOnceWith('CommandOrControl+Shift+M')
  expect(ui.isRecording()).toBe(false)
})

it('leaves Tab navigation and IME key events to their owners', () => {
  const ui = shortcutHost('recording'), preventDefault = vi.fn()
  ui.open()
  ui.press({ key: 'Tab', code: 'Tab', preventDefault })
  expect(preventDefault).not.toHaveBeenCalled()
  const event = { key: 'Escape', nativeEvent: { isComposing: true }, preventDefault }
  ui.press(event); ui.release(event)
  expect(ui.isRecording()).toBe(true)
  expect(preventDefault).not.toHaveBeenCalled()
  expect(ui.onChange).not.toHaveBeenCalled()
  ui.close('focus-out')
  expect(ui.isRecording()).toBe(false)
})

it.each(['Fn', 'RightOption', 'RightCommand'])('confirms the native solo dictation shortcut %s with Enter', async key => {
  const ui = shortcutHost('dictation', 'darwin', '')
  ui.open()
  ui.release({ key: key === 'Fn' ? 'Fn' : key === 'RightOption' ? 'Alt' : 'Meta', code: key === 'Fn' ? 'Fn' : key === 'RightOption' ? 'AltRight' : 'MetaRight' })
  expect(ui.onChange).not.toHaveBeenCalled()
  await ui.save()
  expect(ui.onChange).toHaveBeenCalledExactlyOnceWith(key)
  expect(ui.isRecording()).toBe(false)
})

it('keeps native Fn capture pending until Enter and ignores it after dismissal', async () => {
  const ui = shortcutHost('dictation', 'darwin', '')
  ui.open(); hooks.effects = []; ui.nodes()
  const cleanups = hooks.effects.map(fn => fn())
  const picked = ui.api.dictation.onFnPicked.mock.calls[0][0]
  picked(true)
  expect(ui.keys()).toBe('Fn')
  expect(ui.onChange).not.toHaveBeenCalled()
  await ui.save()
  expect(ui.onChange).toHaveBeenCalledExactlyOnceWith('Fn')
  picked(true)
  expect(ui.isRecording()).toBe(false)
  for (const cleanup of cleanups) cleanup?.()
})

it('keeps save failure feedback when choosing a recommended shortcut', async () => {
  const ui = shortcutHost('dictation')
  ui.onChange.mockRejectedValueOnce(new Error('disk unavailable'))
  await ui.select('Fn')
  expect(toasts.add).toHaveBeenCalledWith({ type: 'error', title: "Couldn't save your changes" })
  expect(ui.find('shortcut').props.children.props.value).toBe('⌘⇧ Space')
})

it.each(['dictation', 'mic', 'recording', 'open'] as const)('suspends shortcuts during %s capture and resumes registration before saving', async kind => {
  const ui = shortcutHost(kind, 'win32', '')
  ui.open(); hooks.effects = []; ui.nodes()
  const cleanups = hooks.effects.map(fn => fn())
  for (const api of Object.values(ui.api)) expect(api.pick).toHaveBeenCalledExactlyOnceWith(true)
  ui.press({ ctrlKey: true, shiftKey: true }); ui.release()
  await ui.save()
  for (const api of Object.values(ui.api)) {
    expect(api.pick).toHaveBeenLastCalledWith(false)
    expect(api.pick.mock.invocationCallOrder.at(-1)!).toBeLessThan(ui.onChange.mock.invocationCallOrder[0])
  }
  for (const cleanup of cleanups) cleanup?.()
  expect(ui.isRecording()).toBe(false)
  ui.open(); hooks.effects = []; ui.nodes()
  const resumed = hooks.effects.map(fn => fn())
  const blur = vi.mocked(window.addEventListener).mock.calls.find(([type]) => type === 'blur')![1] as () => void
  blur()
  expect(ui.isRecording()).toBe(false)
  for (const cleanup of resumed) cleanup?.()
  for (const api of Object.values(ui.api)) expect(api.pick).toHaveBeenLastCalledWith(false)
})

it.each(['recording', 'open'] as const)('refuses common and reserved keys for %s and explains them in the cue', async kind => {
  const ui = shortcutHost(kind)
  ui.open()
  ui.press({ key: 'c', code: 'KeyC', metaKey: true })
  expect(ui.cue()).toBe('Add one more modifier, like ⇧ or ⌥.')
  ui.release({ code: 'KeyC' })
  ui.press({ key: '4', code: 'Digit4', metaKey: true, shiftKey: true })
  expect(ui.cue()).toBe('That key can’t be used. Try another shortcut.')
  expect(ui.find('shortcut-recorder').props['aria-invalid']).toBe(true)
  ui.release({ code: 'Digit4' }); ui.release({ key: 'Shift', code: 'ShiftLeft', metaKey: true }); ui.release({ key: 'Meta', code: 'MetaLeft' })
  await ui.save()
  expect(ui.cue()).toBe('That key can’t be used. Try another shortcut.')
  expect(ui.onChange).not.toHaveBeenCalled()
})

it.each(['darwin', 'win32', 'linux'])('explains how to add another modifier on %s without saving the invalid chord', async platform => {
  const ui = shortcutHost('recording', platform, '')
  ui.open()
  ui.press({ key: 'c', code: 'KeyC', metaKey: platform === 'darwin', ctrlKey: platform !== 'darwin' })
  ui.release({ key: 'c', code: 'KeyC' })
  await ui.save()
  expect(ui.cue()).toBe(platform === 'darwin' ? 'Add one more modifier, like ⇧ or ⌥.' : 'Add one more modifier, like Shift or Alt.')
  expect(ui.onChange).not.toHaveBeenCalled()
  expect(ui.isRecording()).toBe(true)
  ui.press({ metaKey: platform === 'darwin', ctrlKey: platform !== 'darwin', shiftKey: true })
  ui.release(); await ui.save()
  expect(ui.onChange).toHaveBeenCalledExactlyOnceWith('CommandOrControl+Shift+M')
})

it('keeps a rejected shortcut in the popover, announces the error and lets the person try another', async () => {
  const ui = shortcutHost('recording', 'darwin', '')
  ui.onChange.mockResolvedValueOnce({ on: true, canPaste: true, shortcut: '', taken: true })
  ui.open(); ui.press({ metaKey: true, shiftKey: true }); ui.release()
  await ui.save()
  expect(ui.isRecording()).toBe(true)
  expect(ui.keys()).toBe('⌘⇧M')
  expect(ui.cue()).toBe('This shortcut is already in use. Pick a different one.')
  expect(ui.find('recorder-cue').props['aria-live']).toBe('polite')
  for (const api of Object.values(ui.api)) expect(api.pick).toHaveBeenLastCalledWith(true)
  ui.setSaved({ taken: true })
  expect(ui.hint()).toBe('A keyboard shortcut that works in any app.')
  ui.close()
  expect(ui.hint()).toBe('A keyboard shortcut that works in any app.')
  expect(ui.find('shortcut-error').props).toMatchObject({ 'aria-hidden': false, children: 'This shortcut is already in use. Pick a different one.' })
  ui.open()
  ui.press({ key: 'k', code: 'KeyK', metaKey: true, shiftKey: true }); ui.release({ code: 'KeyK' })
  await ui.save()
  expect(ui.onChange).toHaveBeenLastCalledWith('CommandOrControl+Shift+K')
  expect(ui.isRecording()).toBe(false)
})

it('keeps a failed save editable and ignores duplicate Enter while it is pending', async () => {
  const ui = shortcutHost('recording', 'darwin', '')
  let reject!: (error: Error) => void
  ui.onChange.mockImplementationOnce(() => new Promise((_resolve, no) => { reject = no }))
  ui.open(); ui.press({ metaKey: true, shiftKey: true }); ui.release()
  await ui.save(); await ui.save()
  expect(ui.onChange).toHaveBeenCalledOnce()
  reject(new Error('disk unavailable')); await Promise.resolve()
  expect(ui.cue()).toBe("Couldn't save your changes")
  expect(ui.isRecording()).toBe(true)
  await ui.save()
  expect(ui.onChange).toHaveBeenCalledTimes(2)
  expect(ui.isRecording()).toBe(false)
})

it('does not let an old save close a newly opened recorder', async () => {
  const ui = shortcutHost('recording', 'darwin', '')
  let resolve!: (result: { on: boolean; canPaste: boolean; shortcut: string; taken: boolean }) => void
  ui.onChange.mockImplementationOnce(() => new Promise(yes => { resolve = yes }))
  ui.open(); ui.press({ metaKey: true, shiftKey: true }); ui.release(); await ui.save()
  ui.close(); ui.open()
  resolve({ on: true, canPaste: true, shortcut: '', taken: false }); await Promise.resolve()
  expect(ui.isRecording()).toBe(true)
})

it('keeps Dictation history available when its shortcut is disabled', () => {
  vi.stubGlobal('window', { yogurt: { platform: 'darwin' } })
  const nodes = elements(dictationSettingsHost([{ on: false, available: true, shortcut: DEFAULT_SHORTCUT }, []])())
  expect(nodes.find(e => e.props['data-testid'] === 'dictation-shortcut')?.props.disabled).toBe(true)
  expect(nodes.some(e => e.props.detail === 'dictation-history')).toBe(false)
  expect(nodes.some(e => e.props['data-testid'] === 'dictation-history')).toBe(true)
  expect(elements(dictationSettingsHost([{ on: false, available: true, shortcut: DEFAULT_SHORTCUT }, []], 'main')()).some(e => e.props['data-testid'] === 'dictation-history')).toBe(true)
  expect(nodes.some(e => e.props.detail === 'dictionary')).toBe(false)
})

it('explains unavailable shortcuts on Linux without a recorder', () => {
  vi.stubGlobal('window', { yogurt: { platform: 'linux' } })
  const nodes = elements(dictationSettingsHost([{ available: false }, []])())
  expect(nodes.some(e => e.props['data-testid'] === 'dictation-unavailable')).toBe(true)
  expect(nodes.some(e => e.props['data-testid'] === 'dictation-shortcut')).toBe(false)
  const mic = elements(host(MicShortcutSetting, [{ shortcut: '', taken: false, available: false }])())
  expect(mic.some(e => e.props.children === 'Global shortcuts are not available on Linux.')).toBe(true)
})

it('keeps the Fn instructions out of unrelated shortcut pickers, including while recording keys', () => {
  for (const [kind, platform, shortcut] of [['dictation', 'darwin', 'F8'], ['dictation', 'win32', 'Fn'], ['mic', 'darwin', 'Fn']] as const) {
    const ui = shortcutHost(kind, platform, shortcut)
    ui.setSaved({ canPaste: false })
    ui.open()
    expect(ui.find('fn-info')).toBeUndefined()
    ui.close()
    expect(ui.find('fn-info')).toBeUndefined()
  }
})

it('uses the approved dictation label and keeps the missing-shortcut suffix until a shortcut is set', () => {
  vi.stubGlobal('window', { yogurt: { platform: 'darwin' } })
  for (const shortcut of ['', 'F8']) {
    const settings = dictationSettingsHost([{ on: true, available: true, canPaste: true, shortcut }, []])
    const nodes = elements(settings())
    const toggle = nodes.find(e => e.props['data-testid'] === 'dictation-toggle')!
    expect(toggle.props['aria-label']).toBe('Type with your voice')
    expect(nodes.some(e => e.props.children === toggle.props['aria-label'])).toBe(true)
    expect(nodes.some(e => e.type === SettingsInfo && e.props.children === 'Works wherever you can type, with the shortcut below. Speech is processed on this computer.')).toBe(true)
    expect(nodes.some(e => e.props.children === 'No shortcut set.')).toBe(!shortcut)
  }
})

it('the Recent Copy button requests the complete saved dictation by ID even with capture off', async () => {
  const item = { id: 'long-fixture', text: 'A fictional paragraph.\n'.repeat(260), ms: 120000, at: 1 }
  const copy = vi.fn().mockResolvedValue(true)
  vi.stubGlobal('window', { yogurt: { platform: 'darwin', dictation: { copy } } })
  const settings = dictationSettingsHost([{ on: false, available: true, canPaste: false, shortcut: '' }, [item]], 'main')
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
  let saved = { on: true, shortcut: DEFAULT_SHORTCUT, pasteAutomatically: true, restoreClipboard: false, available: true, canPaste: true }
  const set = vi.fn(async patch => (saved = { ...saved, ...patch }))
  vi.stubGlobal('window', { yogurt: { platform, dictation: { set } } })
  const render = dictationSettingsHost([saved, []], 'options')
  const nodes = () => elements(render())
  const ui = { nodes, set, find: (id: string) => nodes().find(e => e.props['data-testid'] === id)! }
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
  const render = dictationSettingsHost([initial, []], 'options')
  const nodes = elements(render())
  expect(nodes.find(e => e.props['data-testid'] === 'dictation-restore-clipboard')?.props).toMatchObject({ disabled: true, 'aria-checked': true })
  expect(nodes.find(e => e.props['data-testid'] === 'dictation-auto-paste')?.props.disabled).toBe(!on)
  expect(elements(dictationSettingsHost([initial, []], 'main')()).find(e => e.props['data-testid'] === 'dictation-history')).toBeDefined()
})

it('requests Accessibility only through the existing explicit Allow action, then refreshes the row', async () => {
  const initial = { on: true, pasteAutomatically: true, restoreClipboard: false, canPaste: false, available: true, shortcut: 'F8', pasteDeferred: true }
  const pasteExplanation = vi.fn(async () => initial), allowPaste = vi.fn(async () => true)
  const settings = vi.fn(async () => ({ ...initial, canPaste: true }))
  vi.stubGlobal('window', { yogurt: { platform: 'darwin', dictation: { pasteExplanation, allowPaste, settings } } })
  const render = dictationSettingsHost([initial, []], 'options')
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

it.each(['dictation', 'mic', 'recording', 'open'] as const)('uses the same taken-key message for %s', kind => {
  vi.stubGlobal('window', { yogurt: { platform: 'win32' } })
  const nodes = elements(host(() => ShortcutSetting({ kind, s: { on: true, shortcut: 'F9', taken: true }, onChange: vi.fn() }))())
  expect(nodes.find(e => e.props['data-testid'] === `${kind}-shortcut-error`)?.props).toMatchObject({ 'aria-hidden': false, children: 'This shortcut is already in use. Pick a different one.' })
})

it.each(['darwin', 'win32', 'linux'])('offers hiding Yogurt from screen sharing in General, off by default, except on Linux (%s)', async platform => {
  const write = vi.fn(async () => {})
  vi.stubGlobal('window', { yogurt: { os: platform, platform, capabilities: {}, settings: { setHideWhenSharing: write } } })
  const settings = host(() => Settings({ focus: 'general/app-behavior' }), [{}, 'notDetermined', { showInMenuBar: true, recordingIndicator: 'pill', hideWhenSharing: false }])
  const find = () => elements(settings()).find(e => e.props['data-testid'] === 'hide-when-sharing-toggle')
  if (platform === 'linux') { expect(find()).toBeUndefined(); return }
  const toggle = host(() => SettingsToggle(find()!.props as any))
  expect(toggle().props['aria-checked']).toBe(false)
  expect(elements(settings()).find(e => e.props.htmlFor === find()!.props.id)?.props.children).toBe('Hide from screen shares')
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
  expect(elements(dictationSettingsHost([initial, []], 'options')()).some(e => e.props['data-testid'] === 'dictation-mute')).toBe(false)
  vi.stubGlobal('window', { yogurt: { platform: 'darwin', dictation: { set } } })
  const settings = dictationSettingsHost([initial, [], undefined, undefined, 'denied'], 'options')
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
  const settings = host(() => Settings({ focus: 'general/app-behavior' }), cells)
  const select = () => elements(settings()).find(e => e.props['data-testid'] === 'settings-visibility')!
  const description = () => elements(settings()).find(e => e.props.id === 'settings-visibility-description')
  expect(select().props.items.map((o: { value: string; label: string }) => [o.value, o.label])).toEqual([
    ['both', 'Menu bar and Dock'], ['menu-bar', 'Menu bar only'], ['dock', 'Dock only'], ['none', 'Neither']])
  expect(description()).toBeUndefined()
  expect(select().props['aria-describedby']).toBeUndefined()
  select().props.onValueChange('none')
  await vi.waitFor(() => expect(get).toHaveBeenCalled())
  await new Promise(resolve => setTimeout(resolve))
  expect(write).toHaveBeenCalledExactlyOnceWith('none')
  expect(select().props.value).toBe('none')
  expect(select().props['aria-describedby']).toBe(description()!.props.id)
  expect(description()!.props.children).toBe('To bring Yogurt back, open it from Spotlight or Applications, or use the Open Yogurt shortcut in Keyboard shortcuts. To quit, press ⌘Q in its window.')
})

it('shows a custom shortcut after the recommendations and normalizes equivalent defaults', async () => {
  const ui = shortcutHost('dictation', 'darwin', 'Command+Shift+Space')
  expect(ui.find('shortcut-presets').props.value).toBe(DEFAULT_SHORTCUT)
  ui.setSaved({ shortcut: 'F8' })
  const items = ui.find('shortcut-presets').props.items
  expect(items.at(-2)).toMatchObject({ value: 'F8', divider: true })
  expect(items.at(-1)).toMatchObject({ value: 'custom', label: 'Custom shortcut…' })
  await ui.select('custom')
  expect(ui.isRecording()).toBe(true)
  expect(ui.onChange).not.toHaveBeenCalled()
})

it('does not replace a cleared custom shortcut with the dropdown fallback', async () => {
  const ui = shortcutHost('dictation', 'darwin', 'F8')
  ui.open()
  await ui.clear()
  ui.find('shortcut-presets').props.onValueChange('Fn')
  expect(ui.onChange).toHaveBeenCalledExactlyOnceWith('')
  await ui.select('RightOption')
  expect(ui.onChange).toHaveBeenLastCalledWith('RightOption')
})

it('can return from the popover to a recommended shortcut', async () => {
  const ui = shortcutHost('dictation', 'darwin', 'F8')
  ui.open()
  await ui.select('Fn')
  expect(ui.onChange).toHaveBeenCalledExactlyOnceWith('Fn')
  expect(ui.isRecording()).toBe(false)
})

it('names select and switch controls without making row labels activate them', async () => {
  const { SettingsLabel, SettingsDisclosure } = await import('../src/renderer/src/components/SettingsKit')
  const { renderToStaticMarkup } = await import('react-dom/server')
  const change = vi.fn()
  const label = SettingsLabel({ htmlFor: 'appearance', children: 'Appearance', className: 'settings-label settings-row-copy' })
  expect(label.type).toBe('span')
  expect(label.props).toMatchObject({ id: 'appearance-label', 'data-settings-control': 'appearance' })
  expect(label.props).not.toHaveProperty('htmlFor')
  expect(label.props).not.toHaveProperty('onClick')
  expect(renderToStaticMarkup(label)).not.toContain('<label')
  const select = elements(SettingsSelect({ id: 'appearance', value: 'light', items: [{ value: 'light', label: 'Light' }], onValueChange: change }))
    .find(node => node.props.id === 'appearance')!
  expect(select.props['aria-labelledby']).toBe(label.props.id)
  const toggle = host(() => SettingsToggle({ id: 'appearance', role: 'switch', 'aria-checked': false, onClick: change }))
  expect(toggle().props['aria-labelledby']).toBe(label.props.id)
  expect(change).not.toHaveBeenCalled()
  await toggle().props.onClick()
  expect(change).toHaveBeenCalledOnce()
  const navigate = vi.fn(), disclosure = SettingsDisclosure({ onClick: navigate, children: 'Updates' })
  expect(disclosure.type).toBe('button')
  disclosure.props.onClick!({} as any)
  expect(navigate).toHaveBeenCalledOnce()
})


it('opens shared info on click without toggling closed, and dismisses on leave or Escape', () => {
  const draw = host(() => SettingsInfo({ children: 'Details', id: 'info-description' }))
  const root = () => elements(draw()).find(e => 'onOpenChange' in e.props)!
  const trigger = () => elements(draw()).find(e => e.props.className === 'settings-info')!
  expect(trigger().props['aria-describedby']).toBe('info-description')
  expect(trigger().props.closeOnClick).toBe(false)
  trigger().props.onClick(); expect(root().props.open).toBe(true)
  trigger().props.onClick(); expect(root().props.open).toBe(true)
  const cancel = vi.fn()
  root().props.onOpenChange(false, { reason: 'trigger-focus', cancel })
  expect(cancel).toHaveBeenCalledOnce()
  expect(root().props.open).toBe(true)
  trigger().props.onMouseLeave(); expect(root().props.open).toBe(false)
  root().props.onOpenChange(true, { reason: 'trigger-focus' }); expect(root().props.open).toBe(true)
  // Escape is passed on, so the same press closes Settings too.
  const allowPropagation = vi.fn()
  root().props.onOpenChange(false, { reason: 'escape-key', allowPropagation }); expect(root().props.open).toBe(false)
  expect(allowPropagation).toHaveBeenCalledOnce()
  expect(elements(draw()).find(e => e.props.id === 'info-description')?.props.children).toBe('Details')
})

it.each(['both', 'menu-bar', 'dock', 'none'])('shows the next meeting setting only when %s includes the menu bar', visibility => {
  vi.stubGlobal('window', { yogurt: { os: 'darwin', capabilities: {} } })
  const draw = host(() => Settings({ focus: 'general' }), [{}, 'notDetermined', { appVisibility: visibility, showInMenuBar: true }])
  const nodes = elements(draw())
  const nextMeeting = nodes.find(e => typeof e.type === 'function' && e.type.name === 'NextMeetingSetting')!
  expect(nextMeeting.props.visible).toBe(['both', 'menu-bar'].includes(visibility))
  const groups = nodes.filter(e => e.type === 'section').map(e => e.props['aria-labelledby'])
  expect(groups).toEqual(['settings-personalization-heading', 'settings-startup-heading', 'settings-app-visibility-heading', 'settings-recording-visibility-heading'])
})

it.each(['darwin', 'win32', 'linux'].flatMap(os => ['both', 'dock', 'menu-bar', 'none'].map(visibility => [os, visibility])))('shows the app icon picker with a Mac Dock or on other platforms (%s, %s)', (os, appVisibility) => {
  vi.stubGlobal('window', { yogurt: { os, capabilities: {} } })
  const settings = host(() => Settings({ focus: 'general' }), [{}, 'notDetermined', { appVisibility, appIcon: 'ribbon' }])
  const picker = elements(settings()).find(e => e.type === AppIconPicker)
  expect(!!picker).toBe(os !== 'darwin' || ['both', 'dock'].includes(appVisibility))
  if (picker) expect(picker.props.value).toBe('ribbon')
})

it('saves app icon changes independently and retains the selection on failure for retry', async () => {
  const write = vi.fn(async () => {})
  vi.stubGlobal('window', { yogurt: { os: 'darwin', capabilities: {}, settings: { setAppIcon: write } } })
  const settings = host(() => Settings({ focus: 'general' }), [{}, 'notDetermined', { appVisibility: 'both', appIcon: 'dynamic' }])
  const picker = () => elements(settings()).find(e => e.type === AppIconPicker)!
  await picker().props.onValueChange('sprout')
  expect(write).toHaveBeenLastCalledWith('sprout')
  expect(picker().props.value).toBe('sprout')
  const waiting = deferred(); write.mockImplementationOnce(() => waiting.promise)
  const save = picker().props.onValueChange('ribbon')
  expect(picker().props.busy).toBe(true)
  await picker().props.onValueChange('frost')
  expect(write).toHaveBeenCalledTimes(2)
  waiting.reject(new Error('write failed')); await save
  expect(picker().props).toMatchObject({ value: 'sprout', busy: false })
  expect(retryToast).toHaveBeenCalledWith('settings-app-icon-retry-error', expect.any(String), 'settings-app-icon-retry', expect.any(Function))
  await vi.mocked(retryToast).mock.lastCall![3]()
  expect(write).toHaveBeenLastCalledWith('ribbon')
  expect(picker().props.value).toBe('ribbon')
})

it('names every app icon radio and sends search focus to the selected icon', () => {
  vi.stubGlobal('window', { yogurt: { os: 'darwin' } })
  const nodes = elements(host(() => AppIconPicker({ value: 'ribbon', busy: false, onValueChange: vi.fn() }))())
  const field = nodes.find(e => e.type === 'fieldset')!
  expect(field.props).toMatchObject({ id: 'settings-app-icon', 'aria-labelledby': 'settings-app-icon-label', 'aria-describedby': 'settings-app-icon-description' })
  const inputs = nodes.filter(e => e.type === 'input')
  expect(inputs.map(e => e.props.value)).toEqual(['dynamic', 'sprout', 'tiers', 'ribbon', 'cultured', 'alloy', 'proof', 'dusk', 'frost'])
  expect(inputs.every(e => e.props.type === 'radio' && e.props.name === inputs[0].props.name)).toBe(true)
  expect(inputs.filter(e => e.props.checked).map(e => e.props.value)).toEqual(['ribbon'])
  const labels = nodes.filter(e => e.type === 'label')
  expect(labels).toHaveLength(9)
  for (const label of labels) {
    expect(elements(label).some(e => e.type === 'input')).toBe(true)
    expect(elements(label).some(e => e.type === 'span' && typeof e.props.children === 'string' && e.props.children.length)).toBe(true)
  }
  const focus = vi.fn(), querySelector = vi.fn(() => ({ focus })), target = { querySelector }
  field.props.onFocus({ target, currentTarget: target })
  expect(querySelector).toHaveBeenCalledWith('input:checked')
  expect(focus).toHaveBeenCalledOnce()
})

it.each(['en', 'de', 'ar'])('moves app icon selection with arrow keys, wraps, and keeps focus while saving in %s', locale => {
  vi.stubGlobal('window', { yogurt: { os: 'darwin' } })
  setLanguage(locale)
  let busy = false
  const field = () => elements(host(() => AppIconPicker({ value: 'dynamic', busy, onValueChange: vi.fn() }))()).find(e => e.type === 'fieldset')!
  const radios = Array.from({ length: 11 }, () => ({ focus: vi.fn(), click: vi.fn() }))
  const currentTarget = { querySelectorAll: () => radios }
  const move = (key: string, index: number) => field().props.onKeyDown({ key, target: radios[index], currentTarget, preventDefault: vi.fn() })
  move(locale === 'ar' ? 'ArrowLeft' : 'ArrowRight', 0)
  expect(radios[1].click).toHaveBeenCalledOnce(); expect(radios[1].focus).toHaveBeenCalledOnce()
  move(locale === 'ar' ? 'ArrowRight' : 'ArrowLeft', 0)
  expect(radios[10].click).toHaveBeenCalledOnce()
  move('ArrowDown', 10); expect(radios[0].click).toHaveBeenCalledOnce()
  move('ArrowUp', 1); expect(radios[0].click).toHaveBeenCalledTimes(2)
  busy = true; move('ArrowDown', 0)
  expect(radios[1].click).toHaveBeenCalledOnce()
  expect(field().props['aria-busy']).toBe(true)
  expect(field().props.disabled).toBeUndefined()
})

it.each(['darwin', 'win32', 'linux'])('shows the platform Dynamic previews on %s', os => {
  vi.stubGlobal('window', { yogurt: { os } })
  const nodes = elements(host(() => AppIconPicker({ value: 'dynamic', busy: false, onValueChange: vi.fn() }))())
  const dynamic = nodes.find(e => e.type === 'label')!
  const images = elements(dynamic).filter(e => e.type === 'img')
  expect(images).toHaveLength(os === 'darwin' ? 3 : 2)
  expect(images.every(e => typeof e.props.src === 'string' && e.props.src.length > 0)).toBe(true)
})

it('explains whom Yogurt contacts before enabling company logos', async () => {
  const write = vi.fn(async () => {})
  vi.stubGlobal('window', { yogurt: { os: 'darwin', platform: 'darwin', capabilities: {}, settings: { setCompanyLogos: write } } })
  const render = (focus: string) => host(() => Settings({ focus }), [{}, 'notDetermined', { showInMenuBar: true, recordingIndicator: 'pill' }])
  expect(elements(render('general/app-behavior')()).some(e => e.props['data-testid'] === 'company-logos-toggle')).toBe(false)
  const settings = render('connections')
  const find = () => elements(settings()).find(e => e.props['data-testid'] === 'company-logos-toggle')
  const toggle = host(() => SettingsToggle(find()!.props as any))
  expect(toggle().props['aria-checked']).toBe(false)
  expect(elements(settings()).find(e => e.props.htmlFor === find()!.props.id)?.props.children).toBe('Company logos')
  expect(elements(settings()).find(e => e.props.id === toggle().props['aria-describedby'])?.type).toBe('p')
  expect(elements(settings()).find(e => e.props.id === toggle().props['aria-describedby'])?.props.children)
    .toBe('Yogurt finds logos for new and existing companies and refreshes them monthly. Company websites can see your IP address.')
  await toggle().props.onClick()
  expect(write).toHaveBeenCalledExactlyOnceWith(true)
  expect(toggle().props['aria-checked']).toBe(true)
})

it('keeps logo results collapsed in connections, with retry only for missing logos after the pass', async () => {
  const retryLogos = vi.fn(async () => {})
  vi.stubGlobal('window', { yogurt: { os: 'darwin', capabilities: {}, directory: { retryLogos } } })
  const render = host(() => Settings({ focus: 'connections' }), [{}, 'granted', { companyLogos: true }])
  const progress = elements(render()).find(e => typeof e.type === 'function' && e.type.name === 'CompanyLogoStatus')!
  const status = { checked: 2, total: 3, found: 1, active: ['fern.example'], missing: ['elm.example'], available: ['fir.example'] }
  const draw = host(() => (progress.type as () => ReactNode)(), [status])
  const trigger = elements(draw()).find(e => e.props['data-testid'] === 'company-logos-progress')!
  expect(elements(trigger).some(e => e.props.children === '2 of 3 checked · 1 with logos')).toBe(true)
  expect(elements(draw()).some(e => e.props['data-testid'] === 'company-logos-results')).toBe(false)
  elements(draw()).find(e => e.props.onOpenChange)!.props.onOpenChange(true)
  expect(elements(draw()).filter(e => e.type === 'bdi').map(e => e.props.children)).toEqual(['fern.example', 'fir.example', 'elm.example'])
  expect(elements(draw()).some(e => e.props.children === 'Retry')).toBe(false)
  status.total = 2; status.active = []
  const done = elements(draw()).find(e => e.props['data-testid'] === 'company-logos-progress')!
  expect(elements(done).some(e => e.props.children === '1 of 2 with logos')).toBe(true)
  expect(elements(done).some(e => e.type === 'progress')).toBe(false)
  await elements(draw()).find(e => e.props.children === 'Retry')!.props.onClick()
  expect(retryLogos).toHaveBeenCalledOnce()
})

it('keeps the filter below the count as a full list narrows to one or no matches and fills again', () => {
  vi.stubGlobal('window', { yogurt: { os: 'darwin', capabilities: {} } })
  const render = host(() => Settings({ focus: 'connections' }), [{}, 'granted', { companyLogos: true }])
  const progress = elements(render()).find(e => typeof e.type === 'function' && e.type.name === 'CompanyLogoStatus')!
  const available = Array.from({ length: 397 }, (_, i) => `company${i}.example`)
  const draw = host(() => (progress.type as () => ReactNode)(), [{ checked: 397, total: 397, found: 397, active: [], missing: [], available }, true])
  for (const [value, count] of [['', 397], ['company396', 1], ['none', 0], ['', 397]] as const) {
    elements(draw()).find(e => e.props['data-testid'] === 'company-logos-filter')!.props.onChange({ target: { value } })
    const results = elements(draw())
    expect(results.filter(e => e.type === 'bdi')).toHaveLength(count)
    expect(results.find(e => e.type === Popover.Positioner)?.props).toMatchObject({ side: 'bottom', collisionAvoidance: { side: 'none' } })
  }
})

it('keeps the logo switch in place and filters the result popover by domain', async () => {
  vi.stubGlobal('window', { yogurt: { os: 'darwin', capabilities: {} } })
  const render = host(() => Settings({ focus: 'connections' }), [{}, 'granted', { companyLogos: true }])
  const progress = elements(render()).find(e => typeof e.type === 'function' && e.type.name === 'CompanyLogoStatus')!
  const status = { checked: 2, total: 3, found: 1, active: ['fern.example'], missing: ['elm.example'], available: ['fir.example'] }
  const draw = host(() => (progress.type as () => ReactNode)(), [status])
  const byId = (id: string) => elements(draw()).find(e => e.props['data-testid'] === id)!
  expect(elements(draw()).some(e => e.type === 'details')).toBe(false)
  elements(draw()).find(e => e.props.onOpenChange)!.props.onOpenChange(true)
  expect(byId('company-logos-results')).toBeDefined()
  Object.assign(status, { total: 4, companies: {
    'fern.example': { name: 'Fern Studio', picture: null }, 'oak.example': { name: 'Silver Hill', picture: null },
    'fir.example': { name: 'Fir', picture: null }, 'elm.example': { name: 'Elm', picture: null },
  } })
  byId('company-logos-filter').props.onChange({ target: { value: 'silver' } })
  expect(elements(draw()).filter(e => e.type === 'bdi').map(e => e.props.children)).toEqual(['oak.example'])
  expect(elements(draw()).some(e => e.type === 'span' && e.props.children === 'Waiting')).toBe(true)
  byId('company-logos-filter').props.onChange({ target: { value: 'ELM' } })
  expect(elements(draw()).filter(e => e.type === 'bdi').map(e => e.props.children)).toEqual(['elm.example'])
})

it('jumps between all nonempty logo groups and keeps retry separate from navigation', () => {
  vi.stubGlobal('window', { yogurt: { os: 'darwin', capabilities: {} } })
  const render = host(() => Settings({ focus: 'connections' }), [{}, 'granted', { companyLogos: true }])
  const progress = elements(render()).find(e => typeof e.type === 'function' && e.type.name === 'CompanyLogoStatus')!
  const status = { checked: 2, total: 4, found: 1, active: ['fern.example'], missing: ['elm.example'], available: ['fir.example'],
    companies: { 'oak.example': { name: 'Oak', picture: null } } }
  const draw = host(() => (progress.type as () => ReactNode)(), [status, true])
  const controls = () => elements(draw()).filter(e => e.props['data-testid']?.startsWith('company-logos-jump-'))
  const labels = () => controls().map(b => elements(b).find(e => e.type === 'span')?.props.children)
  expect(labels()).toEqual(['Checking now', 'Logo found', 'No logo found', 'Waiting'])
  for (const button of controls()) {
    expect(button.type).toBe('button')
    expect(elements(draw()).some(e => e.type === 'ul' && e.props.id === button.props['aria-controls'])).toBe(true)
  }
  const list = { scrollTop: 500, clientHeight: 240 }
  elements(draw()).find(e => e.props['data-testid'] === 'company-logos-list')!.props.ref.current = list
  const click = (index: number, offsetTop: number) => controls()[index].props.onClick({
    currentTarget: { closest: () => ({ offsetHeight: 32, nextElementSibling: { offsetTop } }) },
  })
  click(2, 9250)
  expect(list.scrollTop).toBe(9250 - 3 * 32)
  click(0, 32)
  expect(list.scrollTop).toBe(0)
  status.active = []
  expect(labels()).toEqual(['Logo found', 'No logo found', 'Waiting'])
  click(1, 9250)
  expect(list.scrollTop).toBe(9250 - 2 * 32)
  elements(draw()).find(e => e.props['data-testid'] === 'company-logos-filter')!.props.onChange({ target: { value: 'elm' } })
  expect(labels()).toEqual(['No logo found'])
  click(0, 32)
  expect(list.scrollTop).toBe(0)
})
