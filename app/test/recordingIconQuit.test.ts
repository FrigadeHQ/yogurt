import { setImmediate as nextTurn } from 'node:timers/promises'
import { expect, it, vi } from 'vitest'
import type { BrowserWindow } from 'electron'

const native = vi.hoisted(() => ({ quit: vi.fn(), setIcon: vi.fn(), mark: vi.fn() }))
vi.mock('electron', () => ({
  app: { quit: native.quit, isPackaged: false, dock: { setIcon: native.setIcon }, on: vi.fn() },
  BrowserWindow: { getAllWindows: () => [] },
  nativeTheme: { themeSource: 'system', shouldUseDarkColors: false, on: vi.fn() },
  systemPreferences: { subscribeNotification: vi.fn() },
  nativeImage: { createFromPath: (path: string) => ({ path, isEmpty: () => false }) },
}))
vi.mock('../src/main/notificationBridge', () => ({ macDockRecording: native.mark }))
vi.mock('../src/main/capture', () => ({ recordingPaused: () => false, onRecordingEvent: () => () => {} }))
import { app } from 'electron'
import { activeMeeting, initMeetings, startMeeting, stopMeeting } from '../src/main/meeting'
import { openStore } from '../src/main/store'
import { quitByUser, recordingQuitGuard, resetQuitByUser } from '../src/main/quitByUser'
import { hookRecordingIcon } from '../src/main/recordingIcon'

it.each(['darwin', 'win32'] as const)('keeps the %s recording mark on Cancel and clears it when confirmed quit stops the meeting', async os => {
  const store = openStore(':memory:')
  initMeetings(store)
  app.quit = native.quit
  native.quit.mockReset(); native.setIcon.mockClear(); native.mark.mockClear(); resetQuitByUser()
  const window = { isDestroyed: () => false, setOverlayIcon: vi.fn() }
  hookRecordingIcon({ os, show: true, indicator: () => 'off', window: () => window as unknown as BrowserWindow })
  let choose!: (stop: boolean) => void
  const wait = recordingQuitGuard(() => activeMeeting()?.id, () => new Promise<boolean>(resolve => { choose = resolve }), os)
  native.quit.mockImplementation(() => {
    if (wait(false)) return
    const meeting = activeMeeting()
    if (meeting) stopMeeting(meeting.id, 'quit')
  })
  const marked = () => os === 'darwin'
    ? native.mark.mock.lastCall?.[0] === true
    : window.setOverlayIcon.mock.lastCall?.[0] != null
  try {
    const meeting = startMeeting({ title: 'Review', event: null, app: null })
    expect(marked()).toBe(true)
    quitByUser(); choose(false); await nextTurn()
    expect(activeMeeting()?.id).toBe(meeting.id)
    expect(marked()).toBe(true)
    quitByUser(); choose(true); await nextTurn()
    expect(activeMeeting()).toBeNull()
    expect(marked()).toBe(false)
    if (os === 'darwin') expect(native.setIcon).not.toHaveBeenCalled()
    else expect(window.setOverlayIcon).toHaveBeenLastCalledWith(null, '')
  } finally {
    const meeting = activeMeeting()
    if (meeting) stopMeeting(meeting.id, 'quit')
    store.close()
    resetQuitByUser()
  }
})
