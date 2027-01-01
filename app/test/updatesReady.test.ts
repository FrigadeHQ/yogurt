import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import { activeMeeting, initMeetings, pauseMeetingClock, startMeeting, stopMeeting } from '../src/main/meeting'
import { openStore } from '../src/main/store'
import type { UpdateStatus } from '../src/shared/types'
const handlers = new Map<string, (...args: unknown[]) => any>()
const send = vi.fn()
vi.mock('electron', () => ({
  app: { getVersion: () => '0.3.1', quit: vi.fn() },
  BrowserWindow: { getAllWindows: () => [{ isDestroyed: () => false, webContents: { send } }] },
  ipcMain: { handle: (name: string, fn: (...args: unknown[]) => any) => handlers.set(name, fn) },
  Notification: { isSupported: () => false },
}))
it('publishes ready immediately, protects recordings, and restarts only on request', async () => {
  const { hookUpdates } = await import('../src/main/updates')
  let recording = true
  const restarted = vi.fn()
  await hookUpdates({ file: join(mkdtempSync(join(tmpdir(), 'yogurt-update-')), 'settings.json'), available: false,
    recording: () => recording, fake: { version: '0.3.2', restarted } })
  const status = () => handlers.get('updates:status')!() as UpdateStatus
  expect(status()).toMatchObject({ state: 'ready', next: '0.3.2' })
  expect(send).toHaveBeenCalledWith('updates:status', expect.objectContaining({ state: 'ready' }))
  expect(handlers.get('updates:restart')!()).toBe('blocked')
  expect(status().state).toBe('ready'); expect(restarted).not.toHaveBeenCalled()
  recording = false
  expect(restarted).not.toHaveBeenCalled()
  handlers.get('updates:set')!({}, false)
  expect(status()).toMatchObject({ state: 'ready', on: false })
  handlers.get('updates:set')!({}, true)
  expect(handlers.get('updates:restart')!()).toBe(true)
  expect(restarted).toHaveBeenCalledOnce(); expect(status()).toMatchObject({ state: 'latest', version: '0.3.2', next: undefined })
  expect(handlers.get('updates:restart')!()).toBe(false)
  expect(handlers.has('updates:later')).toBe(true)
})

async function previewUpdate(open = true) {
  const { hookUpdates } = await import('../src/main/updates')
  const dir = mkdtempSync(join(tmpdir(), 'yogurt-preview-update-'))
  vi.useFakeTimers()
  onTestFinished(() => { vi.useRealTimers(); rmSync(dir, { recursive: true, force: true }) })
  const window = new EventEmitter()
  const preview = {
    onceShown: (fn: () => void) => window.once('show', fn),
    hide: vi.fn(), show: vi.fn(() => window.emit('show')),
  }, restarted = vi.fn()
  let refresh!: () => void
  const activity = { recording: false, resuming: false, dictating: false, quitting: false }
  await hookUpdates({ file: join(dir, 'settings.json'), available: false,
    recording: () => activity.recording, resuming: () => activity.resuming,
    dictating: () => activity.dictating, quitting: () => activity.quitting,
    onActivityChange: fn => { refresh = fn }, fake: { version: '999.0.0', restarted, preview } })
  if (open) {
    window.emit('show')
    await vi.advanceTimersByTimeAsync(2000)
  }
  return { preview, restarted, activity, refresh, restart: handlers.get('updates:restart')!, status: handlers.get('updates:status')! }
}

it('offers the preview update two seconds after first showing the window, with the current reminder', async () => {
  const { preview, activity, refresh, restart, status } = await previewUpdate(false)
  await vi.advanceTimersByTimeAsync(5000)
  expect(status().state).toBe('idle')
  preview.show()
  await vi.advanceTimersByTimeAsync(1999)
  activity.dictating = true
  refresh()
  expect(status().state).toBe('idle')
  expect(restart()).toBe(false)
  await vi.advanceTimersByTimeAsync(1)
  expect(status()).toMatchObject({ state: 'ready', next: '999.0.0', restartBlocked: 'dictation' })
  expect(restart()).toBe('blocked')
})

it('keeps preview pending for two seconds and reopens once on the new version', async () => {
  const { preview, restarted, restart, status } = await previewUpdate()
  const request = restart()
  await vi.advanceTimersByTimeAsync(1999)
  expect(restart()).toBe('blocked')
  expect(status().state).toBe('ready')
  expect(preview.hide).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  expect(await request).toBe(true)
  expect(preview.hide).toHaveBeenCalledOnce()
  expect(preview.show).not.toHaveBeenCalled()
  expect(status()).toMatchObject({ state: 'latest', version: '999.0.0', next: undefined })
  await vi.advanceTimersByTimeAsync(400)
  expect(preview.show).toHaveBeenCalledOnce()
  expect(restarted).toHaveBeenCalledOnce()
  await vi.advanceTimersByTimeAsync(2500)
  expect(status().state).toBe('latest')
  expect(restart()).toBe(false)
})

it.each(['recording', 'resuming', 'dictating'] as const)('cancels the preview restart even if %s ends during the delay', async kind => {
  const { activity, refresh, restart, status, preview, restarted } = await previewUpdate()
  const request = restart()
  await vi.advanceTimersByTimeAsync(1000)
  activity[kind] = true
  refresh()
  expect(await request).toBe('blocked')
  activity[kind] = false
  refresh()
  await vi.advanceTimersByTimeAsync(2500)
  expect(status()).toMatchObject({ state: 'ready', restartBlocked: undefined })
  expect(preview.hide).not.toHaveBeenCalled()
  expect(preview.show).not.toHaveBeenCalled()
  expect(restarted).not.toHaveBeenCalled()
  const retry = restart()
  await vi.advanceTimersByTimeAsync(2500)
  expect(await retry).toBe(true)
  expect(preview.show).toHaveBeenCalledOnce()
})

it('rechecks activity before hiding the preview even without a notification', async () => {
  const { activity, restart, preview } = await previewUpdate()
  const request = restart()
  activity.dictating = true
  await vi.advanceTimersByTimeAsync(2000)
  expect(await request).toBe('blocked')
  expect(preview.hide).not.toHaveBeenCalled()
})

it('does not reopen the preview if the user quits while it is hidden', async () => {
  const { activity, restart, preview } = await previewUpdate()
  const request = restart()
  await vi.advanceTimersByTimeAsync(2000)
  expect(await request).toBe(true)
  activity.quitting = true
  await vi.advanceTimersByTimeAsync(400)
  expect(preview.show).not.toHaveBeenCalled()
})

it('a closing window cannot interrupt Resume or prevent the next restart reminder', async () => {
  const { hookUpdates } = await import('../src/main/updates')
  let resuming = false, refresh!: () => void
  await hookUpdates({ file: join(mkdtempSync(join(tmpdir(), 'yogurt-update-')), 'settings.json'), available: false,
    recording: () => false, resuming: () => resuming, onActivityChange: fn => { refresh = fn },
    fake: { version: '0.3.2', restarted: vi.fn() } })
  send.mockImplementationOnce(() => { throw new Error('Window closed') })
  resuming = true
  expect(refresh).not.toThrow()
  expect(handlers.get('updates:restart')!()).toBe('blocked')
  resuming = false
  refresh()
  expect(send).toHaveBeenLastCalledWith('updates:status', expect.objectContaining({ restartBlocked: undefined }))
})

it('protects resuming, recording, pause and dictation even before the windows catch up', async () => {
  const { hookUpdates } = await import('../src/main/updates')
  const store = openStore(':memory:')
  initMeetings(store)
  try {
    let resuming = false, dictating = false, refresh!: () => void
    const restarted = vi.fn()
    await hookUpdates({ file: join(mkdtempSync(join(tmpdir(), 'yogurt-update-')), 'settings.json'), available: false,
      recording: () => !!activeMeeting(), resuming: () => resuming, dictating: () => dictating,
      onActivityChange: fn => { refresh = fn }, fake: { version: '0.3.2', restarted } })
    const restart = handlers.get('updates:restart')!
    const blocked = (reason: 'recording' | 'dictation') => {
      expect(restart()).toBe('blocked')
      refresh()
      expect(send).toHaveBeenLastCalledWith('updates:status', expect.objectContaining({ state: 'ready', restartBlocked: reason }))
    }
    resuming = true
    blocked('recording')
    const meeting = startMeeting({ title: 'Demo', event: null, app: null })
    resuming = false
    blocked('recording')
    pauseMeetingClock(meeting.id, true)
    blocked('recording')
    dictating = true
    stopMeeting(meeting.id)
    blocked('dictation')
    dictating = false
    refresh()
    expect(send).toHaveBeenLastCalledWith('updates:status', expect.objectContaining({ state: 'ready', restartBlocked: undefined }))
    expect(restarted).not.toHaveBeenCalled()
    expect(restart()).toBe(true)
    expect(restarted).toHaveBeenCalledOnce()
  } finally { store.close() }
})
