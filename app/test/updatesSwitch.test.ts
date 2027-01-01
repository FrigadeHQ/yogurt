import { EventEmitter } from 'node:events'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'

const handlers = new Map<string, (...a: unknown[]) => unknown>()
const app = Object.assign(new EventEmitter(), { getVersion: () => '0.3.6', quit: vi.fn() })
vi.mock('electron', () => ({
  app,
  BrowserWindow: { getAllWindows: () => [] },
  ipcMain: { handle: (name: string, fn: (...a: unknown[]) => unknown) => handlers.set(name, fn) },
  Notification: { isSupported: () => false },
  net: { fetch: async () => ({ ok: true }) },
}))
const updater = Object.assign(new EventEmitter(), { autoDownload: false, autoInstallOnAppQuit: false, logger: undefined, checkForUpdates: vi.fn(async () => {}), quitAndInstall: vi.fn() })
vi.mock('electron-updater', () => ({ default: { autoUpdater: updater } }))

it('updates are on by default, and turning them off also keeps a downloaded version from installing on quit', async () => {
  vi.useFakeTimers()
  const { hookUpdates } = await import('../src/main/updates')
  const file = join(mkdtempSync(join(tmpdir(), 'yogurt-updates-')), 'settings.json')
  await hookUpdates({ file, available: true, recording: () => false })
  expect((handlers.get('updates:status')!() as { on: boolean }).on).toBe(true)
  expect(updater.autoInstallOnAppQuit).toBe(true)
  handlers.get('updates:set')!({}, false)
  expect(updater.autoInstallOnAppQuit).toBe(false)
  handlers.get('updates:set')!({}, true)
  expect(updater.autoInstallOnAppQuit).toBe(true)
  vi.useRealTimers()
})

it('Later hides only this version for this app session without changing installation or Settings restart', async () => {
  vi.useFakeTimers()
  try {
    updater.removeAllListeners()
    const { hookUpdates } = await import('../src/main/updates')
    const file = join(mkdtempSync(join(tmpdir(), 'yogurt-updates-')), 'settings.json')
    await hookUpdates({ file, available: true, recording: () => false })
    const status = () => handlers.get('updates:status')!() as import('../src/shared/types').UpdateStatus
    handlers.get('updates:later')!()
    updater.emit('update-downloaded', { version: '0.3.7' })
    expect(status()).toMatchObject({ state: 'ready', next: '0.3.7', dismissed: false })
    handlers.get('updates:later')!()
    expect(status()).toMatchObject({ state: 'ready', next: '0.3.7', dismissed: true, on: true })
    expect(updater.autoInstallOnAppQuit).toBe(true)
    const restart = handlers.get('updates:restart')!()
    app.emit('will-quit')
    expect(await restart).toBe(true)
    updater.emit('update-downloaded', { version: '0.3.7' })
    expect(status().dismissed).toBe(true)
    updater.emit('update-downloaded', { version: '0.3.8' })
    expect(status()).toMatchObject({ state: 'ready', next: '0.3.8', dismissed: false })
    handlers.get('updates:later')!()
    expect(status().dismissed).toBe(true)
    updater.removeAllListeners()
    await hookUpdates({ file, available: true, recording: () => false })
    updater.emit('update-downloaded', { version: '0.3.8' })
    expect(status().dismissed).toBe(false)
    expect(updater.autoInstallOnAppQuit).toBe(true)
  } finally { vi.clearAllTimers(); vi.useRealTimers() }
})

it('a cancelled update quit unlocks restart and a later ordinary quit does not reopen Yogurt', async () => {
  vi.useFakeTimers()
  try {
    updater.removeAllListeners()
    const { hookUpdates, cancelUpdateRestart, restartRequested, finishQuit } = await import('../src/main/updates')
    const file = join(mkdtempSync(join(tmpdir(), 'yogurt-updates-')), 'settings.json')
    await hookUpdates({ file, available: true, recording: () => false })
    updater.emit('update-downloaded', { version: '0.3.7' })
    const restart = handlers.get('updates:restart')!
    const first = restart()
    expect(restartRequested()).toBe(true)
    expect(restart()).toBe('blocked')
    cancelUpdateRestart()
    expect(await first).toBe('blocked')
    expect(restartRequested()).toBe(false)
    expect(app.listenerCount('will-quit')).toBe(0)
    app.quit.mockClear()
    finishQuit()
    expect(app.quit).toHaveBeenCalledOnce()
    expect(updater.quitAndInstall).not.toHaveBeenCalled()
    const failed = restart()
    updater.quitAndInstall.mockImplementationOnce(() => { throw new Error('installer unavailable') })
    expect(finishQuit).toThrow('installer unavailable')
    expect(await failed).toBe(false)
    expect(restartRequested()).toBe(false)
    updater.quitAndInstall.mockClear()
    const second = restart()
    finishQuit()
    expect(updater.quitAndInstall).toHaveBeenCalledExactlyOnceWith(true, true)
    app.emit('will-quit')
    expect(await second).toBe(true)
  } finally { vi.clearAllTimers(); vi.useRealTimers() }
})

it.each(['recording', 'resuming', 'dictating'])('cancels an accepted restart if %s starts while saving', async activity => {
  vi.useFakeTimers()
  try {
    updater.removeAllListeners()
    updater.quitAndInstall.mockClear()
    const { hookUpdates, finishQuit, restartRequested } = await import('../src/main/updates')
    let busy = false
    await hookUpdates({ file: join(mkdtempSync(join(tmpdir(), 'yogurt-updates-')), 'settings.json'), available: true,
      recording: () => busy && activity === 'recording', resuming: () => busy && activity === 'resuming',
      dictating: () => busy && activity === 'dictating' })
    updater.emit('update-downloaded', { version: '0.3.7' })
    const restart = handlers.get('updates:restart')!
    const request = restart()
    expect(restartRequested()).toBe(true)
    busy = true
    expect(finishQuit()).toBe(false)
    expect(await request).toBe('blocked')
    expect(restartRequested()).toBe(false)
    busy = false
    expect(updater.quitAndInstall).not.toHaveBeenCalled()
    const retry = restart()
    expect(finishQuit()).toBe(true)
    expect(updater.quitAndInstall).toHaveBeenCalledOnce()
    app.emit('will-quit')
    expect(await retry).toBe(true)
  } finally { vi.clearAllTimers(); vi.useRealTimers() }
})

it('an installer error event releases the quit and keeps the update ready to retry', async () => {
  vi.useFakeTimers()
  try {
    updater.removeAllListeners()
    const { hookUpdates, finishQuit, restartRequested, cancelUpdateRestart } = await import('../src/main/updates')
    const onInstallError = vi.fn()
    await hookUpdates({ file: join(mkdtempSync(join(tmpdir(), 'yogurt-updates-')), 'settings.json'), available: true,
      recording: () => false, onInstallError })
    updater.emit('update-downloaded', { version: '0.3.7' })
    const restart = handlers.get('updates:restart')!
    const request = restart()
    finishQuit()
    updater.emit('error', new Error('installer refused'))
    expect(await request).toBe(false)
    expect(onInstallError).toHaveBeenCalledOnce()
    expect(restartRequested()).toBe(false)
    expect(handlers.get('updates:status')!()).toMatchObject({ state: 'ready' })
    const retry = restart()
    expect(restartRequested()).toBe(true)
    cancelUpdateRestart()
    expect(await retry).toBe('blocked')
  } finally { vi.clearAllTimers(); vi.useRealTimers() }
})

it('a running copy fetches the feed once per UTC day; Check for updates still checks right away', async () => {
  vi.useFakeTimers()
  try {
    updater.removeAllListeners()
    updater.checkForUpdates.mockClear()
    const { hookUpdates } = await import('../src/main/updates')
    const { loadSettings, saveSettings } = await import('../src/main/settings')
    const file = join(mkdtempSync(join(tmpdir(), 'yogurt-updates-')), 'settings.json')
    let clock = Date.parse('2026-11-23T22:00:00Z')
    const now = () => clock
    // checked earlier today: nothing at start
    saveSettings(file, { lastUpdateCheck: Date.parse('2026-11-23T08:00:00Z') })
    await hookUpdates({ file, available: true, recording: () => false, now, jitterMs: 20 * 60 * 1000 })
    const tick = async (ms: number) => { clock += ms; await vi.advanceTimersByTimeAsync(ms) }
    await tick(60 * 60 * 1000)
    expect(updater.checkForUpdates).not.toHaveBeenCalled()
    // the day rolls over at 00:00 UTC, but this copy waits for its jitter
    await tick(75 * 60 * 1000)
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(0)
    await tick(15 * 60 * 1000)
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(1)
    updater.emit('update-not-available')
    expect(loadSettings(file).lastUpdateCheck).toBe(clock)
    await tick(6 * 60 * 60 * 1000)
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(1)
    handlers.get('updates:check')!()
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(2)
  } finally { vi.clearAllTimers(); vi.useRealTimers() }
})

it('a feed that fails to arrive is tried again, and turning updates off stops the daily check', async () => {
  vi.useFakeTimers()
  try {
    updater.removeAllListeners()
    updater.checkForUpdates.mockClear()
    const { hookUpdates } = await import('../src/main/updates')
    const file = join(mkdtempSync(join(tmpdir(), 'yogurt-updates-')), 'settings.json')
    await hookUpdates({ file, available: true, recording: () => false, now: () => Date.parse('2026-11-23T12:00:00Z'), jitterMs: 0 })
    await vi.advanceTimersByTimeAsync(30_000)
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(1)
    updater.emit('error', new Error('offline'))
    await vi.advanceTimersByTimeAsync(15 * 60 * 1000)
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(2)
    handlers.get('updates:set')!({}, false)
    updater.emit('error', new Error('offline'))
    await vi.advanceTimersByTimeAsync(60 * 60 * 1000)
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(2)
  } finally { vi.clearAllTimers(); vi.useRealTimers() }
})

it('a copy waiting to restart onto a new version still fetches the feed once a day, and nothing else changes', async () => {
  vi.useFakeTimers()
  try {
    updater.removeAllListeners()
    updater.checkForUpdates.mockClear()
    const { hookUpdates, feedUrl } = await import('../src/main/updates')
    const { loadSettings, saveSettings } = await import('../src/main/settings')
    const file = join(mkdtempSync(join(tmpdir(), 'yogurt-updates-')), 'settings.json')
    let clock = Date.parse('2026-11-23T22:00:00Z')
    const now = () => clock
    const pings: string[] = []
    let online = true
    const ping = async (url: string) => { pings.push(url); if (!online) throw new Error('offline'); return { ok: true } }
    saveSettings(file, { lastUpdateCheck: Date.parse('2026-11-23T08:00:00Z') })
    await hookUpdates({ file, available: true, recording: () => false, now, jitterMs: 0, ping })
    const status = () => handlers.get('updates:status')!() as import('../src/shared/types').UpdateStatus
    updater.emit('update-downloaded', { version: '0.3.80' })
    const tick = async (ms: number) => { clock += ms; await vi.advanceTimersByTimeAsync(ms) }
    // the same UTC day: nothing
    await tick(60 * 60 * 1000)
    expect(pings).toHaveLength(0)
    // next UTC day, offline: tried again next tick, the day's check not used up
    online = false
    for (let i = 0; i < 4; i++) await tick(15 * 60 * 1000)
    expect(pings).toHaveLength(1)
    expect(loadSettings(file).lastUpdateCheck).toBe(Date.parse('2026-11-23T08:00:00Z'))
    online = true
    await tick(15 * 60 * 1000)
    expect(pings).toEqual([feedUrl(process.platform), feedUrl(process.platform)])
    expect(loadSettings(file).lastUpdateCheck).toBe(clock)
    // once a day only, never through the updater, and the downloaded version still waits for a restart
    await tick(6 * 60 * 60 * 1000)
    expect(pings).toHaveLength(2)
    expect(updater.checkForUpdates).not.toHaveBeenCalled()
    expect(status()).toMatchObject({ state: 'ready', next: '0.3.80' })
    await tick(24 * 60 * 60 * 1000)
    expect(pings).toHaveLength(3)
  } finally { vi.clearAllTimers(); vi.useRealTimers() }
})

it('the feed for each platform is the file the updater reads, from the newest release', async () => {
  const { feedUrl } = await import('../src/main/updates')
  expect(feedUrl('darwin')).toBe('https://github.com/FrigadeHQ/yogurt/releases/latest/download/latest-mac.yml')
  expect(feedUrl('win32')).toBe('https://github.com/FrigadeHQ/yogurt/releases/latest/download/latest.yml')
  expect(feedUrl('linux')).toBe('https://github.com/FrigadeHQ/yogurt/releases/latest/download/latest-linux.yml')
})
