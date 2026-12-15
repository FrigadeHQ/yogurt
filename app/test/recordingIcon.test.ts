import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { BrowserWindow } from 'electron'
import { APP_ICON_ALTERNATES, type AppIcon } from '../src/shared/appIcon'
import type { RecordingIndicator } from '../src/shared/types'

const state = vi.hoisted(() => ({
  meeting: null as { id: string } | null, paused: false, change: () => {}, event: (_e: { t: string }) => {}, language: () => {},
  theme: { themeSource: 'system', shouldUseDarkColors: false, systemDark: false }, appearance: () => {}, created: () => {}, linuxTheme: (_dark: boolean) => {}, windows: [] as any[], mark: vi.fn(),
  app: { isPackaged: false, dock: { setIcon: vi.fn() }, on: (name: string, fn: () => void) => { if (name === 'browser-window-created') state.created = fn }, once: vi.fn() },
  createImage: vi.fn((path: string) => ({ path, isEmpty: (): boolean => false })),
}))
vi.mock('electron', () => ({ app: state.app, BrowserWindow: { getAllWindows: () => state.windows }, nativeImage: { createFromPath: state.createImage }, nativeTheme: { get themeSource() { return state.theme.themeSource }, get shouldUseDarkColors() { return state.theme.shouldUseDarkColors }, get shouldUseDarkColorsForSystemIntegratedUI() { return state.theme.systemDark }, on: (_name: string, fn: () => void) => { state.appearance = fn } } }))
vi.mock('../src/main/notificationBridge', () => ({ macDockRecording: state.mark }))
vi.mock('../src/main/linuxIconTheme', () => ({ linuxIconTheme: (fn: (dark: boolean) => void) => { state.linuxTheme = fn; return vi.fn() } }))
vi.mock('../src/main/meeting', () => ({ activeMeeting: () => state.meeting, onMeetingChange: (fn: () => void) => { state.change = fn } }))
vi.mock('../src/main/capture', () => ({ recordingPaused: () => state.paused, onRecordingEvent: (fn: typeof state.event) => { state.event = fn } }))
vi.mock('../src/shared/i18n', async original => ({ ...await original<typeof import('../src/shared/i18n')>(), onLanguage: (fn: () => void) => { state.language = fn } }))
import { setLanguage, t } from '../src/shared/i18n'
import { hookRecordingIcon } from '../src/main/recordingIcon'

const window = () => ({ setIcon: vi.fn(), isDestroyed: vi.fn(() => false), setOverlayIcon: vi.fn() })
const basename = (path: string) => path.split(/[\\/]/).at(-1)
beforeEach(() => {
  vi.clearAllMocks()
  state.meeting = null; state.paused = false; state.app.isPackaged = false
  state.theme = { themeSource: 'system', shouldUseDarkColors: false, systemDark: false }; state.windows = []
  state.appearance = () => {}; state.created = () => {}; state.linuxTheme = () => {}
  state.change = () => {}; state.event = () => {}; state.language = () => {}
})
afterEach(() => { vi.restoreAllMocks(); setLanguage('en') })

const hook = (os = 'darwin', indicator: () => RecordingIndicator = () => 'off', win?: ReturnType<typeof window>, show = true) =>
  hookRecordingIcon({ os, appIcon: () => 'sprout', indicator, window: () => win as unknown as BrowserWindow | undefined, show })

it('applies the saved alternate on launch, marks recording with Off, and restores it on stop', () => {
  hook()
  expect(basename(state.app.dock.setIcon.mock.lastCall![0].path)).toBe('sprout.png')
  state.meeting = { id: 'meeting' }; state.change()
  expect(basename(state.app.dock.setIcon.mock.lastCall![0].path)).toBe('sprout-recording.png')
  state.change() // Unrelated meeting metadata must not redraw the Dock.
  expect(state.app.dock.setIcon).toHaveBeenCalledTimes(2)
  state.meeting = null; state.change()
  expect(basename(state.app.dock.setIcon.mock.lastCall![0].path)).toBe('sprout.png')
})

it('clears on pause, restores on resume, and keeps the mark when only the microphone is muted', () => {
  state.meeting = { id: 'meeting' }
  hook()
  state.event({ t: 'mic-state' }); state.event({ t: 'level' })
  expect(state.app.dock.setIcon).toHaveBeenCalledTimes(1)
  state.paused = true; state.event({ t: 'paused' })
  expect(basename(state.app.dock.setIcon.mock.lastCall![0].path)).toBe('sprout.png')
  state.paused = false; state.event({ t: 'paused' })
  expect(basename(state.app.dock.setIcon.mock.lastCall![0].path)).toBe('sprout-recording.png')
  expect(state.createImage).toHaveBeenCalledTimes(2)
})

it.each(['pill', 'notch'] as const)('follows indicator changes during an active recording and clears on %s', choice => {
  state.meeting = { id: 'meeting' }
  let indicator: RecordingIndicator = 'pill'
  const refresh = hook('darwin', () => indicator)
  indicator = 'notch'; refresh()
  expect(state.app.dock.setIcon).toHaveBeenCalledOnce()
  indicator = 'off'; refresh()
  expect(basename(state.app.dock.setIcon.mock.lastCall![0].path)).toBe('sprout-recording.png')
  indicator = choice; refresh()
  expect(basename(state.app.dock.setIcon.mock.lastCall![0].path)).toBe('sprout.png')
})

it('does not mark an already paused recording on startup', () => {
  state.meeting = { id: 'meeting' }; state.paused = true
  hook()
  expect(basename(state.app.dock.setIcon.mock.lastCall![0].path)).toBe('sprout.png')
  state.paused = false; state.event({ t: 'paused' })
  expect(state.app.dock.setIcon).toHaveBeenCalledTimes(2)
})

it('uses the packaged assets for both recording and restoring the Dock icon', () => {
  const previous = Object.getOwnPropertyDescriptor(process, 'resourcesPath')
  Object.defineProperty(process, 'resourcesPath', { value: '/yogurt/Resources', configurable: true })
  try {
    state.app.isPackaged = true; state.meeting = { id: 'meeting' }
    hook()
    expect(state.createImage).toHaveBeenLastCalledWith(expect.stringMatching(/Resources[\\/]app-icons[\\/]sprout-recording\.png$/))
    state.meeting = null; state.change()
    expect(state.createImage).toHaveBeenLastCalledWith(expect.stringMatching(/Resources[\\/]app-icons[\\/]sprout\.png$/))
  } finally {
    if (previous) Object.defineProperty(process, 'resourcesPath', previous)
    else Reflect.deleteProperty(process, 'resourcesPath')
  }
})

it('sets the Windows overlay with its accessible label and clears it on pause and stop', () => {
  const win = window()
  hook('win32', () => 'off', win)
  expect(win.setOverlayIcon).toHaveBeenLastCalledWith(null, '')
  state.meeting = { id: 'meeting' }; state.change()
  expect(basename(win.setOverlayIcon.mock.lastCall![0].path)).toBe('recording-overlay.png')
  expect(win.setOverlayIcon.mock.lastCall![1]).toBe('Yogurt is recording')
  state.paused = true; state.event({ t: 'paused' })
  expect(win.setOverlayIcon).toHaveBeenLastCalledWith(null, '')
  state.paused = false; state.event({ t: 'paused' })
  expect(win.setOverlayIcon.mock.lastCall![0]).not.toBeNull()
  state.meeting = null; state.change()
  expect(win.setOverlayIcon).toHaveBeenLastCalledWith(null, '')
  expect(state.app.dock.setIcon).not.toHaveBeenCalled()
})

it('restores the Windows overlay on window recreation/show and refreshes its translated label', () => {
  let win: ReturnType<typeof window> | undefined
  state.meeting = { id: 'meeting' }
  const refresh = hookRecordingIcon({ os: 'win32', show: true, indicator: () => 'off', window: () => win as unknown as BrowserWindow | undefined })
  win = window(); refresh()
  expect(win.setOverlayIcon.mock.lastCall![1]).toBe('Yogurt is recording')
  win.isDestroyed.mockReturnValue(true); refresh()
  expect(win.setOverlayIcon).toHaveBeenCalledOnce()
  win = window(); refresh(); refresh()
  expect(win.setOverlayIcon).toHaveBeenCalledTimes(2)
  setLanguage('fr'); state.language()
  expect(win.setOverlayIcon.mock.lastCall![1]).toBe(t('Yogurt is recording'))
  expect(win.setOverlayIcon.mock.lastCall![1]).not.toBe('Yogurt is recording')
  expect(state.createImage).toHaveBeenCalledOnce()
})

it('clears the Windows overlay when Pill is selected during a recording', () => {
  const win = window()
  state.meeting = { id: 'meeting' }
  let indicator: RecordingIndicator = 'off'
  const refresh = hook('win32', () => indicator, win)
  expect(win.setOverlayIcon.mock.lastCall![0]).not.toBeNull()
  indicator = 'pill'; refresh()
  expect(win.setOverlayIcon).toHaveBeenLastCalledWith(null, '')
})

it.each(['darwin', 'win32', 'linux'])('does not touch native icons in background mode on %s', os => {
  state.meeting = { id: 'meeting' }
  const win = window()
  hook(os, () => 'off', win, false)()
  state.change(); state.event({ t: 'paused' }); state.language()
  expect(state.createImage).not.toHaveBeenCalled()
  expect(win.setOverlayIcon).not.toHaveBeenCalled()
  expect(state.app.dock.setIcon).not.toHaveBeenCalled()
})

it('reports an unreadable icon without disturbing capture, then retries the update', () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  state.createImage.mockReturnValueOnce({ path: 'missing', isEmpty: () => true })
  state.meeting = { id: 'meeting' }
  expect(() => hook()).not.toThrow()
  expect(console.error).toHaveBeenCalledWith('Recording icon update failed', expect.any(Error))
  expect(state.app.dock.setIcon).not.toHaveBeenCalled()
  state.change()
  expect(state.app.dock.setIcon).toHaveBeenCalledOnce()
})

it('retries a rejected native Dock update without caching the failed state', () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  state.app.dock.setIcon.mockImplementationOnce(() => { throw new Error('Dock unavailable') })
  state.meeting = { id: 'meeting' }
  expect(() => hook()).not.toThrow()
  state.change()
  expect(state.app.dock.setIcon).toHaveBeenCalledTimes(2)
})

const lastIcon = () => basename(state.app.dock.setIcon.mock.lastCall![0].path)
it('leaves Dynamic to macOS through appearance changes and recording', () => {
  hookRecordingIcon({ os: 'darwin', show: true, indicator: () => 'off', window: () => undefined })
  expect(state.app.dock.setIcon).not.toHaveBeenCalled()
  state.theme.shouldUseDarkColors = true; state.appearance()
  expect(state.app.dock.setIcon).not.toHaveBeenCalled()
  state.meeting = { id: 'meeting' }; state.change()
  expect(state.mark).toHaveBeenLastCalledWith(true)
  expect(state.createImage).not.toHaveBeenCalled()
  state.paused = true; state.event({ t: 'paused' })
  expect(state.mark).toHaveBeenLastCalledWith(false)
  state.paused = false; state.event({ t: 'paused' })
  expect(state.mark).toHaveBeenLastCalledWith(true)
  state.meeting = null; state.change()
  expect(state.mark).toHaveBeenLastCalledWith(false)
  expect(state.app.dock.setIcon).not.toHaveBeenCalled()
})

it.each(Object.keys(APP_ICON_ALTERNATES) as Exclude<AppIcon, 'dynamic'>[])('keeps %s through appearance, recording, pause and indicator changes', icon => {
  let indicator: RecordingIndicator = 'off'
  const refresh = hookRecordingIcon({ os: 'darwin', show: true, appIcon: () => icon, indicator: () => indicator, window: () => undefined })
  expect(lastIcon()).toBe(`${icon}.png`)
  state.theme.shouldUseDarkColors = true; state.appearance()
  expect(state.app.dock.setIcon).toHaveBeenCalledOnce()
  state.meeting = { id: 'meeting' }; state.change()
  expect(lastIcon()).toBe(`${icon}-recording.png`)
  state.paused = true; state.event({ t: 'paused' })
  expect(lastIcon()).toBe(`${icon}.png`)
  state.paused = false; state.event({ t: 'paused' })
  expect(lastIcon()).toBe(`${icon}-recording.png`)
  indicator = 'pill'; refresh()
  expect(lastIcon()).toBe(`${icon}.png`)
  indicator = 'off'; refresh()
  state.meeting = null; state.change()
  expect(lastIcon()).toBe(`${icon}.png`)
})

it('applies a new selection immediately during recording and restores that choice', () => {
  let icon: AppIcon = 'sprout'
  state.meeting = { id: 'meeting' }
  const refresh = hookRecordingIcon({ os: 'darwin', show: true, appIcon: () => icon, indicator: () => 'off', window: () => undefined })
  expect(lastIcon()).toBe('sprout-recording.png')
  icon = 'ribbon'; refresh()
  expect(lastIcon()).toBe('ribbon-recording.png')
  state.meeting = null; state.change()
  expect(lastIcon()).toBe('ribbon.png')
  icon = 'dynamic'; state.theme.shouldUseDarkColors = true; refresh()
  expect(state.app.dock.setIcon).toHaveBeenLastCalledWith(null)
})

it('resets the bundle icon and uses its native recording mark when changing back to Dynamic', () => {
  let choice: AppIcon = 'frost'
  let indicator: RecordingIndicator = 'off'
  state.meeting = { id: 'meeting' }
  const update = hookRecordingIcon({ os: 'darwin', show: true, appIcon: () => choice, indicator: () => indicator, window: () => undefined })
  expect(lastIcon()).toBe('frost-recording.png')
  choice = 'dynamic'; update()
  expect(state.app.dock.setIcon).toHaveBeenLastCalledWith(null)
  expect(state.mark).toHaveBeenLastCalledWith(true)
  indicator = 'pill'; update()
  expect(state.mark).toHaveBeenLastCalledWith(false)
  expect(state.app.dock.setIcon).toHaveBeenCalledTimes(2)
})

it.each(['win32', 'linux'])('sets every %s window, including future ones, and follows system theme independently of the app', os => {
  const first = window(), second = window(), closed = window(); closed.isDestroyed.mockReturnValue(true)
  state.windows = [first, second, closed]
  let choice: AppIcon = 'dynamic'
  const update = hookRecordingIcon({ os, show: true, appIcon: () => choice, indicator: () => 'off', window: () => first as unknown as BrowserWindow })
  for (const win of [first, second]) expect(basename(win.setIcon.mock.lastCall![0].path)).toBe('dynamic-light.png')
  expect(closed.setIcon).not.toHaveBeenCalled()
  state.theme.themeSource = 'light'; state.theme.shouldUseDarkColors = false; state.theme.systemDark = true
  if (os === 'linux') state.linuxTheme(true); else state.appearance()
  for (const win of [first, second]) expect(basename(win.setIcon.mock.lastCall![0].path)).toBe('dynamic-dark.png')
  const later = window(); state.windows.push(later); state.created()
  expect(basename(later.setIcon.mock.lastCall![0].path)).toBe('dynamic-dark.png')
  choice = 'frost'; update()
  for (const win of [first, second, later]) expect(basename(win.setIcon.mock.lastCall![0].path)).toBe('frost.png')
  state.meeting = { id: 'meeting' }; state.change()
  for (const win of [first, second, later]) expect(basename(win.setIcon.mock.lastCall![0].path)).toBe(os === 'linux' ? 'frost-recording.png' : 'frost.png')
  state.paused = true; state.event({ t: 'paused' })
  for (const win of [first, second, later]) expect(basename(win.setIcon.mock.lastCall![0].path)).toBe('frost.png')
  expect(state.app.dock.setIcon).not.toHaveBeenCalled(); expect(state.mark).not.toHaveBeenCalled()
})

it('keeps updating other windows when one window rejects its icon', () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const first = window(), second = window()
  first.setIcon.mockImplementationOnce(() => { throw Error('window closed') })
  state.windows = [first, second]
  const update = hookRecordingIcon({ os: 'win32', show: true, indicator: () => 'pill', window: () => undefined })
  expect(second.setIcon).toHaveBeenCalledOnce()
  update()
  expect(first.setIcon).toHaveBeenCalledTimes(2); expect(second.setIcon).toHaveBeenCalledOnce()
})
