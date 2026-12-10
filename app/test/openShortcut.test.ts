import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { hookOpenShortcut } from '../src/main/openShortcut'
import { loadSettings, updateSettings } from '../src/main/settings'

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
  const actual = process
  vi.stubGlobal('process', new Proxy(actual, { get: (obj, key) => key === 'platform' ? platform : Reflect.get(obj, key) }))
})
afterEach(() => { for (const fn of cleanup.splice(0)) fn(); vi.clearAllMocks(); vi.unstubAllGlobals(); ipc.keys.clear(); ipc.handlers.clear(); ipc.taken.clear(); platform = 'darwin' })

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'open-shortcut-'))
  const d = { settingsFile: join(dir, 'settings.json'), open: vi.fn() }
  const service = hookOpenShortcut(d)
  cleanup.push(() => { service.stop(); rmSync(dir, { recursive: true, force: true }) })
  const call = (k: string, ...args: unknown[]) => ipc.handlers.get('open-shortcut:' + k)!({ sender: {} }, ...args)
  return { d, service, call, saved: () => loadSettings(d.settingsFile) }
}

it('has no keys until the person picks some', () => {
  const { call, saved } = fixture()
  expect(call('settings')).toEqual({ available: true, shortcut: '', taken: false })
  expect(ipc.keys.size).toBe(0)
  expect(saved()).not.toHaveProperty('openShortcut')
})

it('brings Yogurt forward from any app each press, and clearing it frees the keys', () => {
  const { d, call, service, saved } = fixture()
  expect(call('set', 'CommandOrControl+Alt+Y')).toEqual({ available: true, shortcut: 'CommandOrControl+Alt+Y', taken: false })
  expect(saved().openShortcut).toBe('CommandOrControl+Alt+Y')
  expect(ipc.send).toHaveBeenCalledWith('open-shortcut:settings-changed')
  ipc.keys.get('CommandOrControl+Alt+Y')!()
  ipc.keys.get('CommandOrControl+Alt+Y')!()
  expect(d.open).toHaveBeenCalledTimes(2)
  expect(call('set', '')).toMatchObject({ shortcut: '', taken: false })
  expect(ipc.keys.size).toBe(0)
  expect(saved()).not.toHaveProperty('openShortcut')
  call('set', 'F9')
  service.stop()
  expect(ipc.keys.size).toBe(0)
})

it('registers the saved keys at start', () => {
  const dir = mkdtempSync(join(tmpdir(), 'open-shortcut-saved-'))
  const file = join(dir, 'settings.json'), open = vi.fn()
  updateSettings(file, { openShortcut: 'F9' })
  const service = hookOpenShortcut({ settingsFile: file, open })
  cleanup.push(() => { service.stop(); rmSync(dir, { recursive: true, force: true }) })
  ipc.keys.get('F9')!()
  expect(open).toHaveBeenCalledOnce()
})

it.each(['darwin', 'win32'])('refuses dictation, mic and recording keys, including aliases, on %s', os => {
  platform = os
  const { call, d, saved } = fixture()
  call('set', 'F9')
  updateSettings(d.settingsFile, { micShortcut: 'CommandOrControl+Shift+M', recordingShortcut: 'CommandOrControl+Shift+R', dictation: { on: false } })
  for (const key of ['Space', 'M', 'R']) {
    const shortcut = (os === 'darwin' ? 'Shift+Command+' : 'Shift+Control+') + key
    expect(call('set', shortcut)).toEqual({ available: true, shortcut: 'F9', taken: true })
    expect(saved().openShortcut).toBe('F9')
    expect([...ipc.keys.keys()]).toEqual(['F9'])
  }
  expect(call('set', 'F10').taken).toBe(false)
})

it('reports another app owning the keys, and steps aside while a shortcut field learns new keys', () => {
  const { call } = fixture()
  ipc.taken.add('F9')
  expect(call('set', 'F9').taken).toBe(true)
  expect(ipc.keys.size).toBe(0)
  expect(call('set', 'F10').taken).toBe(false)
  const owner = Object.assign(new EventEmitter(), { isFocused: () => true })
  ipc.owner.mockReturnValue(owner)
  call('pick', true)
  expect(ipc.keys.size).toBe(0)
  owner.emit('blur')
  expect([...ipc.keys.keys()]).toEqual(['F10'])
})

it('refuses shortcuts the system or every app uses, and keys that are not accelerators', () => {
  const { call, saved } = fixture()
  for (const shortcut of ['Escape', 'CommandOrControl+C', 'Alt+E', 'Shift+A', 'CommandOrControl+Shift+3', 'Fn', 'RightOption', 'x'.repeat(80), 42, null]) {
    expect(call('set', shortcut)).toMatchObject({ shortcut: '' })
  }
  expect(ipc.keys.size).toBe(0)
  expect(saved()).not.toHaveProperty('openShortcut')
})

it('is not offered on Linux, like the other global shortcuts', () => {
  platform = 'linux'
  const { call } = fixture()
  expect(call('set', 'CommandOrControl+Alt+Y')).toEqual({ available: false, shortcut: '', taken: false })
  expect(ipc.keys.size).toBe(0)
})
