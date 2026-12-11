import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { hookRecordingShortcut } from '../src/main/recordingShortcut'
import { loadSettings, updateSettings } from '../src/main/settings'
import { systemShortcut } from '../src/shared/dictation'

// Mocks only: a real global shortcut is never registered here
const ipc = vi.hoisted(() => ({ handlers: new Map<string, (...args: any[]) => any>(), keys: new Map<string, () => void>(), taken: new Set<string>(), owner: vi.fn(), send: vi.fn() }))
vi.mock('electron', () => ({
  ipcMain: { handle: (k: string, f: () => void) => ipc.handlers.set(k, f), on: (k: string, f: () => void) => ipc.handlers.set(k, f) },
  globalShortcut: {
    register: (k: string, f: () => void) => !ipc.taken.has(k) && !ipc.keys.has(k) && !!ipc.keys.set(k, f),
    unregister: (k: string) => ipc.keys.delete(k),
  },
  BrowserWindow: { getAllWindows: () => [{ isDestroyed: () => false, webContents: { send: ipc.send } }], fromWebContents: (sender: object) => ipc.owner(sender) },
}))
let platform = 'darwin'
const cleanup: (() => void)[] = []
beforeEach(() => {
  vi.useFakeTimers()
  const actual = process
  vi.stubGlobal('process', new Proxy(actual, { get: (obj, key) => key === 'platform' ? platform : Reflect.get(obj, key) }))
})
afterEach(() => { for (const fn of cleanup.splice(0)) fn(); vi.clearAllMocks(); vi.useRealTimers(); vi.unstubAllGlobals(); ipc.keys.clear(); ipc.handlers.clear(); ipc.taken.clear(); platform = 'darwin' })

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'recording-shortcut-'))
  let recording: { id: string } | null = null
  const d = { settingsFile: join(dir, 'settings.json'), recording: () => recording,
    start: vi.fn(async () => { recording = { id: 'm1' } }), stop: vi.fn(() => { recording = null }) }
  const service = hookRecordingShortcut(d)
  cleanup.push(() => { service.stop(); rmSync(dir, { recursive: true, force: true }) })
  const call = (k: string, ...args: unknown[]) => ipc.handlers.get('recording-shortcut:' + k)!({ sender: {} }, ...args)
  return { d, service, call, saved: () => loadSettings(d.settingsFile) }
}

it('is off by default: no shortcut saved and nothing registered', async () => {
  const { call } = fixture()
  expect(await call('settings')).toEqual({ available: true, shortcut: '', taken: false })
  expect(ipc.keys.size).toBe(0)
})

it('starts a recording when idle and stops it while recording or paused, one toggle a second', async () => {
  const { d, call, service, saved } = fixture()
  expect(await call('set', 'CommandOrControl+Shift+R')).toEqual({ available: true, shortcut: 'CommandOrControl+Shift+R', taken: false })
  expect(saved().recordingShortcut).toBe('CommandOrControl+Shift+R')
  const press = () => ipc.keys.get('CommandOrControl+Shift+R')!()
  press()
  expect(d.start).toHaveBeenCalledOnce()
  // a held key repeats on Windows: the repeat does not stop the recording it just started
  press()
  expect(d.stop).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1000)
  press()
  expect(d.stop).toHaveBeenCalledExactlyOnceWith('m1')
  vi.advanceTimersByTime(1000)
  press()
  expect(d.start).toHaveBeenCalledTimes(2)
  // Clear: unregistered and nothing saved
  expect(await call('set', '')).toMatchObject({ shortcut: '', taken: false })
  expect(ipc.keys.size).toBe(0)
  expect(saved()).not.toHaveProperty('recordingShortcut')
  await call('set', 'F9')
  service.stop()
  expect(ipc.keys.size).toBe(0)
})

it.each(['darwin', 'win32'])('refuses dictation, mic and Open Yogurt keys, including aliases, on %s', os => {
  platform = os
  const { call, d, saved } = fixture()
  call('set', 'F9')
  updateSettings(d.settingsFile, { micShortcut: 'CommandOrControl+Shift+M', openShortcut: 'CommandOrControl+Shift+Y', dictation: { on: false } })
  for (const key of ['Space', 'M', 'Y']) {
    const shortcut = (os === 'darwin' ? 'Shift+Command+' : 'Shift+Control+') + key
    expect(call('set', shortcut)).toEqual({ available: true, shortcut: 'F9', taken: true })
    expect(saved().recordingShortcut).toBe('F9')
    expect([...ipc.keys.keys()]).toEqual(['F9'])
  }
  expect(call('set', 'F10').taken).toBe(false)
})

it('reports another app owning the keys, including after picking ends', () => {
  const { call } = fixture()
  ipc.taken.add('F9')
  expect(call('set', 'F9').taken).toBe(true)
  expect(ipc.keys.size).toBe(0)
  ipc.owner.mockReturnValue(Object.assign(new EventEmitter(), { isFocused: () => true }))
  call('pick', true)
  ipc.taken.add('F10')
  expect(call('set', 'F10').taken).toBe(false)
  ipc.send.mockClear()
  call('pick', false)
  expect(call('settings').taken).toBe(true)
  expect(ipc.send).toHaveBeenCalledWith('recording-shortcut:settings-changed')
})

it('waits while its own field learns a new shortcut, until the field is done or loses focus', async () => {
  const { call } = fixture()
  await call('set', 'CommandOrControl+Shift+R')
  const owner = Object.assign(new EventEmitter(), { isFocused: () => true })
  ipc.owner.mockReturnValue(owner)
  call('pick', true)
  expect(ipc.keys.size).toBe(0)
  call('pick', false)
  expect(ipc.keys.size).toBe(1)
  call('pick', true)
  owner.emit('blur')
  expect(ipc.keys.size).toBe(1)
  expect(owner.listenerCount('closed')).toBe(0)
  call('pick', true); owner.emit('closed')
  expect(ipc.keys.size).toBe(1)
  call('pick', true)
  const other = Object.assign(new EventEmitter(), { isFocused: () => true })
  ipc.owner.mockReturnValue(other); call('pick', false)
  expect(ipc.keys.size).toBe(0)
})

it('refuses shortcuts the system or every app uses, Escape, and keys that are not accelerators', async () => {
  const { call, saved } = fixture()
  for (const shortcut of ['Escape', 'Shift+Escape', 'CommandOrControl+C', 'Alt+E', 'Shift+A', 'Control+Space', 'CommandOrControl+Shift+3', 'Fn', 'RightOption', 'Shift+Command+4', 'Control+Control+R', 'Unknown+Shift+R', 'Command+Shift+', 'x'.repeat(80), 42, null]) {
    expect(await call('set', shortcut)).toMatchObject({ shortcut: '' })
  }
  expect(ipc.keys.size).toBe(0)
  expect(saved()).not.toHaveProperty('recordingShortcut')
})

it('marks system and typing shortcuts on Mac and Windows', () => {
  for (const ok of ['CommandOrControl+Shift+R', 'CommandOrControl+Control+R', 'Control+Alt+R', 'F9', 'Shift+F9']) expect(systemShortcut(ok, true)).toBe(false)
  // one modifier: every app's own (⌘C), a typed character (⌥E, ⇧A), the input switch (⌃Space); ⌥⇧ types characters too
  for (const no of ['CommandOrControl+C', 'Alt+E', 'Shift+A', 'Control+Space', 'Alt+Shift+K', 'CommandOrControl+Shift+4', 'CommandOrControl+Control+Q', 'Shift+Command+4', 'Ctrl+Cmd+Q', 'Escape']) expect(systemShortcut(no, true)).toBe(true)
  for (const ok of ['CommandOrControl+Shift+R', 'CommandOrControl+Alt+Shift+R', 'F9']) expect(systemShortcut(ok, false)).toBe(false)
  // Ctrl+Alt is AltGr on many keyboards (it types @ or €); the Windows key's combinations and Alt+F4 are Windows' own
  for (const no of ['CommandOrControl+Alt+Q', 'Super+Shift+S', 'Alt+F4', 'Alt+Tab', 'CommandOrControl+V', 'Alt+Ctrl+Q', 'Win+Shift+S', 'Super+F9']) expect(systemShortcut(no, false)).toBe(true)
})

it('is not offered on Linux, like dictation', async () => {
  platform = 'linux'
  const { call } = fixture()
  expect(await call('set', 'CommandOrControl+Shift+R')).toEqual({ available: false, shortcut: '', taken: false })
  expect(ipc.keys.size).toBe(0)
})
