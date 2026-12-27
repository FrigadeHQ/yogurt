import { afterEach, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { APP_ICON_ALTERNATES, appIconOf } from '../src/shared/appIcon'

const handlers = vi.hoisted(() => new Map<string, (...args: any[]) => any>())
const windows = vi.hoisted(() => [] as { isDestroyed(): boolean; webContents: { send(channel: string, value: unknown): void } }[])
vi.mock('electron', () => ({ app: { getPreferredSystemLanguages: () => ['en-US'] }, ipcMain: { handle: (name: string, fn: (...args: any[]) => any) => handlers.set(name, fn) }, BrowserWindow: { getAllWindows: () => windows }, nativeTheme: {} }))
import { hookPreferences } from '../src/main/preferences'
import { loadSettings, updateSettings } from '../src/main/settings'

const dirs: string[] = []
afterEach(() => { dirs.splice(0).forEach(dir => rmSync(dir, { recursive: true, force: true })); handlers.clear(); windows.length = 0 })
const fixture = (os = 'darwin') => {
  const dir = mkdtempSync(join(tmpdir(), 'yogurt-icon-pref-')); dirs.push(dir)
  const file = join(dir, 'settings.json'), changed = vi.fn()
  const hook = () => hookPreferences({ file, os, appIconChanged: changed, permissions: {} as Parameters<typeof hookPreferences>[0]['permissions'], ask: false, setLogin: vi.fn(), loginOn: () => false, macName: () => '', relaunch: () => false, setTrayVisible: vi.fn(), setDockVisible: vi.fn(), setShowNextMeeting: vi.fn() })
  hook()
  return { file, changed, hook, get: () => handlers.get('settings:get')!(), set: (value: unknown) => handlers.get('settings:app-icon')!(null, value) }
}

it('defaults to Dynamic, persists every alternate across restart and applies each immediately', () => {
  const f = fixture()
  expect(f.get().appIcon).toBe('dynamic')
  updateSettings(f.file, { openAtLogin: true })
  for (const icon of Object.keys(APP_ICON_ALTERNATES)) {
    f.set(icon)
    expect(loadSettings(f.file)).toEqual({ openAtLogin: true, appIcon: icon })
    expect(f.changed).toHaveBeenLastCalledWith(icon)
    f.hook()
    expect(f.get().appIcon).toBe(icon)
  }
  f.set('dynamic'); f.hook()
  expect(loadSettings(f.file)).toEqual({ openAtLogin: true })
  expect(f.get().appIcon).toBe('dynamic')
  expect(f.changed).toHaveBeenLastCalledWith('dynamic')
})

it('rejects unsupported icon values and paths without changing the stored choice', () => {
  const f = fixture()
  f.set('sprout'); f.changed.mockClear()
  for (const bad of [null, undefined, true, 0, [], {}, '', 'byte', 'ripple', 'gelato', 'ube', 'carbon', 'clear', 'toString', '__proto__', '../dock', '/tmp/icon.png']) {
    f.set(bad)
    expect(appIconOf(bad)).toBe('dynamic')
  }
  expect(loadSettings(f.file)).toEqual({ appIcon: 'sprout' })
  expect(f.changed).not.toHaveBeenCalled()
})

it('hiding the Dock preserves the icon through a restart and showing it again', () => {
  const f = fixture(); f.set('ribbon')
  for (const visibility of ['menu-bar', 'none', 'dock', 'both']) {
    handlers.get('settings:visibility')!(null, visibility)
    f.hook()
    expect(f.get().appIcon).toBe('ribbon')
    expect(loadSettings(f.file).appIcon).toBe('ribbon')
  }
})

it.each(['win32', 'linux'])('persists and applies icons on %s', os => {
  const f = fixture(os)
  f.set('sprout')
  expect(loadSettings(f.file)).toEqual({ appIcon: 'sprout' })
  expect(f.changed).toHaveBeenCalledWith('sprout')
})

it('tells every open window the new icon, and nothing when the value is rejected', () => {
  const f = fixture(), open = vi.fn(), closed = vi.fn()
  windows.push({ isDestroyed: () => false, webContents: { send: open } }, { isDestroyed: () => true, webContents: { send: closed } })
  f.set('frost'); f.set('../dock'); f.set('dynamic')
  expect(open.mock.calls).toEqual([['settings:app-icon', 'frost'], ['settings:app-icon', 'dynamic']])
  expect(closed).not.toHaveBeenCalled()
})
