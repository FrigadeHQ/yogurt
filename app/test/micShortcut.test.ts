import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { hookMicShortcut } from '../src/main/micShortcut'
import { loadSettings, updateSettings } from '../src/main/settings'
import { DEFAULT_SHORTCUT, sameShortcut } from '../src/shared/dictation'
import type { MicState } from '../src/shared/types'

const rig = vi.hoisted(() => ({
  handlers: new Map<string, (...args: any[]) => any>(), keys: new Map<string, () => void>(),
  starts: new Set<() => void>(), stops: new Set<() => void>(),
  id: undefined as string | undefined, state: 'on' as MicState, paused: false,
  send: vi.fn(), owner: vi.fn(), register: vi.fn(), unregister: vi.fn(), mute: vi.fn(),
}))
vi.mock('electron', () => ({
  ipcMain: { on: (key: string, fn: (...args: any[]) => any) => rig.handlers.set(key, fn), handle: (key: string, fn: (...args: any[]) => any) => rig.handlers.set(key, fn) },
  globalShortcut: { register: rig.register, unregister: rig.unregister },
  BrowserWindow: { fromWebContents: rig.owner, getAllWindows: () => [{ isDestroyed: () => false, webContents: { send: rig.send } }] },
}))
vi.mock('../src/main/meeting', () => ({
  activeMeeting: () => rig.id ? { id: rig.id, paused: rig.paused } : null,
  onMeetingStart: (fn: () => void) => { rig.starts.add(fn); return () => rig.starts.delete(fn) },
  onMeetingStop: (fn: () => void) => { rig.stops.add(fn); return () => rig.stops.delete(fn) },
}))
vi.mock('../src/main/capture', () => ({ recordingMicState: () => rig.state, setMicMuted: rig.mute }))
let dir: string, file: string, service: ReturnType<typeof hookMicShortcut> | undefined
const call = (name: string, ...args: unknown[]) => rig.handlers.get('mic-shortcut:' + name)!({}, ...args)
const begin = () => { rig.id = 'recording'; rig.state = 'on'; for (const fn of rig.starts) fn() }
const end = () => { rig.id = undefined; for (const fn of rig.stops) fn() }
const platform = (value: string) => vi.stubGlobal('process', new Proxy(process, { get: (obj, key) => key === 'platform' ? value : Reflect.get(obj, key) }))
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'mic-shortcut-')); file = join(dir, 'settings.json')
  platform('darwin')
  rig.register.mockImplementation((key: string, fn: () => void) => {
    if (rig.keys.has(key)) return false
    rig.keys.set(key, fn); return true
  })
  rig.unregister.mockImplementation((key: string) => rig.keys.delete(key))
  rig.mute.mockImplementation((_id: string, muted: boolean) => {
    if (rig.paused) return false
    rig.state = muted ? 'off' : 'on'; return true
  })
})
afterEach(() => {
  service?.stop(); service = undefined
  rig.handlers.clear(); rig.keys.clear(); rig.starts.clear(); rig.stops.clear()
  rig.id = undefined; rig.paused = false
  vi.unstubAllGlobals(); vi.resetAllMocks(); rmSync(dir, { recursive: true, force: true })
})

it.each(['darwin', 'win32'])('leaves keys free while idle, claims them on start, and releases them on stop on %s', os => {
  platform(os); service = hookMicShortcut(file)
  expect(call('settings')).toEqual({ shortcut: '', taken: false, available: true })
  call('set', { shortcut: 'CommandOrControl+Shift+M' })
  expect(rig.register).not.toHaveBeenCalled()
  begin()
  const press = rig.keys.get('CommandOrControl+Shift+M')!
  press(); press()
  expect(rig.mute.mock.calls).toEqual([['recording', true, 'shortcut'], ['recording', false, 'shortcut']])
  end()
  expect(rig.keys.size).toBe(0)
  expect(rig.unregister).toHaveBeenCalledExactlyOnceWith('CommandOrControl+Shift+M')
  press(); expect(rig.mute).toHaveBeenCalledTimes(2)
  begin(); expect(rig.keys.size).toBe(1)
})

it('does nothing without keys and releases a cleared binding during recording', () => {
  service = hookMicShortcut(file); begin()
  expect(rig.register).not.toHaveBeenCalled()
  call('set', { shortcut: 'F9' }); expect(rig.keys.size).toBe(1)
  call('set', { shortcut: '' }); expect(rig.keys.size).toBe(0)
  end(); begin(); expect(rig.keys.size).toBe(0)
})

it('keeps the binding through pause/resume and toggles the current confirmed mic state', () => {
  updateSettings(file, { micShortcut: 'F9' }); service = hookMicShortcut(file); begin()
  const press = rig.keys.get('F9')!
  press(); expect(rig.state).toBe('off')
  rig.paused = true; press()
  expect(rig.state).toBe('off'); expect(rig.keys.get('F9')).toBe(press)
  rig.paused = false; press(); expect(rig.state).toBe('on')
  // A click on another surface is read on the next shortcut press.
  rig.state = 'off'; press(); expect(rig.mute).toHaveBeenLastCalledWith('recording', false, 'shortcut')
  expect(rig.register).toHaveBeenCalledTimes(1)
})

it.each(['darwin', 'win32'])('refuses dictation keys even while idle or dictation is off on %s', os => {
  platform(os); updateSettings(file, { micShortcut: 'F9', dictation: { on: false } })
  service = hookMicShortcut(file)
  const alias = os === 'darwin' ? 'Shift+Command+Space' : 'Shift+Control+Space'
  expect(sameShortcut(alias, DEFAULT_SHORTCUT, os === 'darwin')).toBe(true)
  expect(call('set', { shortcut: alias })).toEqual({ shortcut: 'F9', taken: true, available: true })
  expect(loadSettings(file).micShortcut).toBe('F9')
  begin(); expect([...rig.keys.keys()]).toEqual(['F9'])
})

it.each(['darwin', 'win32'])('refuses recording and Open Yogurt keys while idle on %s', os => {
  platform(os); updateSettings(file, { micShortcut: 'F9', recordingShortcut: 'CommandOrControl+Shift+R', openShortcut: 'CommandOrControl+Alt+Y' })
  service = hookMicShortcut(file)
  const shortcut = os === 'darwin' ? 'Shift+Command+R' : 'Shift+Control+R'
  expect(call('set', { shortcut })).toEqual({ shortcut: 'F9', taken: true, available: true })
  expect(call('set', { shortcut: os === 'darwin' ? 'Alt+Command+Y' : 'Alt+Control+Y' })).toEqual({ shortcut: 'F9', taken: true, available: true })
  expect(loadSettings(file).micShortcut).toBe('F9')
  begin(); expect([...rig.keys.keys()]).toEqual(['F9'])
})

it('reports a taken key on record start and retries on the next recording', () => {
  rig.keys.set('F9', () => {})
  updateSettings(file, { micShortcut: 'F9' }); service = hookMicShortcut(file); begin()
  expect(call('settings').taken).toBe(true)
  expect(rig.send).toHaveBeenCalledWith('mic-shortcut:settings-changed')
  end(); expect(rig.unregister).not.toHaveBeenCalled()
  rig.keys.delete('F9'); begin()
  expect(call('settings').taken).toBe(false)
  rig.keys.get('F9')!(); expect(rig.mute).toHaveBeenCalledOnce()
})

it('suspends the binding while picking and restores it on blur or close', () => {
  const owner = Object.assign(new EventEmitter(), { isFocused: () => true })
  rig.owner.mockReturnValue(owner)
  updateSettings(file, { micShortcut: 'F9' }); service = hookMicShortcut(file); begin()
  for (const event of ['blur', 'closed']) {
    call('pick', true); expect(rig.keys.size).toBe(0)
    owner.emit(event); expect(rig.keys.has('F9')).toBe(true)
    expect(owner.listenerCount('blur') + owner.listenerCount('closed')).toBe(0)
  }
  call('pick', true); call('set', { shortcut: 'F10' }); expect(rig.keys.size).toBe(0)
  call('pick', false); expect([...rig.keys.keys()]).toEqual(['F10'])
})

it('reports a conflict discovered after the picker releases the chosen keys', () => {
  rig.owner.mockReturnValue(Object.assign(new EventEmitter(), { isFocused: () => true }))
  service = hookMicShortcut(file); begin()
  call('pick', true)
  rig.keys.set('F9', () => {})
  expect(call('set', { shortcut: 'F9' }).taken).toBe(false)
  rig.send.mockClear()
  call('pick', false)
  expect(call('settings').taken).toBe(true)
  expect(rig.send).toHaveBeenCalledWith('mic-shortcut:settings-changed')
})

it('mirrors dictation availability on Linux and validates the settings boundary', () => {
  platform('linux'); service = hookMicShortcut(file)
  expect(call('set', { shortcut: 'F9' })).toEqual({ shortcut: '', taken: false, available: false })
  begin(); expect(rig.register).not.toHaveBeenCalled()
  platform('darwin'); service.stop(); service = hookMicShortcut(file)
  for (const shortcut of [null, 42, {}, 'x'.repeat(60), 'Fn', 'RightOption']) call('set', { shortcut })
  expect(loadSettings(file).micShortcut).toBeUndefined()
  expect(rig.register).not.toHaveBeenCalled()
})
