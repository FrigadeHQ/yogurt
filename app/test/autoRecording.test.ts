import { EventEmitter } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { automaticRecorder, finishDiscards } from '../src/main/autoRecording'
import { activeCapture, Capture, hookCapture, recordingFinished } from '../src/main/capture'
import { activeMeeting, initMeetings, onMeetingStart, onMeetingStop, onMeetingStopSaved, prepareMeeting, resumeMeeting, startMeeting, stopMeeting } from '../src/main/meeting'
import { openStore, type Store } from '../src/main/store'
import { detectsMeetings, type Settings } from '../src/main/settings'
import { Watcher } from '../src/main/watch'
import type { Reading } from '../src/main/detectSignals'

const event = { id: 'e', title: 'Review', start: 1000, end: 2000, attendees: [], url: null }
const call = { key: 'event:e:1000', app: 'Zoom', title: event.title, event }
let store: Store, root: string
const dirOf = (id: string) => join(root, id)
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'yogurt-auto-'))
  store = openStore(join(root, 'test.db'))
  initMeetings(store)
})
afterEach(() => { store.close(); rmSync(root, { recursive: true, force: true }) })

function fixture(settings: Settings = { autoRecordCalls: true }) {
  const notify = vi.fn<(id: string, name: string, remind: boolean, cancel: () => void) => void>()
  const ready = vi.fn(() => true)
  const canRecord = vi.fn(async () => true)
  const changed = vi.fn(), checkCapture = vi.fn<(cancel: () => void) => void>()
  const record = automaticRecorder({ store, dirOf, checkCapture, settings: () => settings, ready, canRecord, notify,
    settle: recordingFinished, open: () => false, changed })
  return { record, notify, ready, canRecord, changed, checkCapture, cancel: () => notify.mock.calls[0][3]() }
}

it('enables recording mid-call with reminders off and respects Cancel and Stop across switches', async () => {
  const settings: Settings = { meetingReminders: 'off' }
  const f = fixture(settings), offer = vi.fn()
  const zoom = { bundleId: 'us.zoom.xos', name: 'Zoom' }
  const signals: Reading = { micApps: [zoom], events: [event] }
  const watcher = new Watcher({ read: async () => signals, now: () => event.start, active: activeMeeting,
    bindApp: vi.fn(), recordCall: f.record, offer, hide: vi.fn(), askStop: vi.fn() })
  const toggle = async (on: boolean) => {
    settings.autoRecordCalls = on
    watcher.setAutomatic(on)
    watcher.setDetectionEnabled(detectsMeetings(settings))
    await watcher.tick()
  }
  const offStart = onMeetingStart(() => watcher.cleared()), offStop = onMeetingStop(m => watcher.stopped(m))
  try {
    await toggle(false)
    expect(activeMeeting()).toBeNull()
    await toggle(true)
    const id = activeMeeting()!.id
    expect(f.notify).toHaveBeenCalledExactlyOnceWith(id, 'Review', true, expect.any(Function))
    f.cancel()
    await vi.waitFor(() => expect(f.changed).toHaveBeenCalledWith(id))
    expect(store.meeting(id)).toBeUndefined()
    await toggle(false)
    signals.events = []
    await toggle(true)
    expect(activeMeeting()).toBeNull()
    signals.micApps = []
    await watcher.tick()
    signals.events = [{ ...event, id: 'another' }]
    signals.micApps = [zoom]
    await watcher.tick()
    expect(activeMeeting()?.eventId).toBe('another')
    stopMeeting(activeMeeting()!.id)
    await toggle(false)
    signals.events = []
    await toggle(true)
    expect(activeMeeting()).toBeNull()
    expect(f.notify).toHaveBeenCalledTimes(2)
    expect(offer).not.toHaveBeenCalled()
  } finally { offStart(); offStop() }
})

it('starts an ongoing call without a popup when recording notifications are off', async () => {
  const f = fixture({ autoRecordCalls: true, notifyAutoRecording: false })
  const watcher = new Watcher({ read: async () => ({ micApps: [{ bundleId: 'us.zoom.xos', name: 'Zoom' }], events: [] }),
    now: () => event.start, active: activeMeeting, bindApp: vi.fn(), recordCall: f.record,
    offer: vi.fn(), hide: vi.fn(), askStop: vi.fn() })
  await watcher.tick()
  watcher.setAutomatic(true)
  await watcher.tick()
  expect(activeMeeting()?.app).toBe('Zoom')
  expect(f.notify).not.toHaveBeenCalled()
  stopMeeting(activeMeeting()!.id)
})

it('ignores an old call if opt-in changes while permissions are being checked', async () => {
  const f = fixture()
  const signals: Reading = { micApps: [], events: [event] }
  const watcher = new Watcher({ read: async () => signals, now: () => event.start, active: activeMeeting,
    bindApp: vi.fn(), recordCall: f.record, offer: vi.fn(), hide: vi.fn(), askStop: vi.fn() })
  watcher.setAutomatic(true)
  await watcher.tick()
  f.canRecord.mockImplementationOnce(async () => {
    watcher.setAutomatic(false)
    watcher.setAutomatic(true)
    return true
  })
  signals.micApps = [{ bundleId: 'us.zoom.xos', name: 'Zoom' }]
  await watcher.tick()
  await watcher.tick()
  expect(f.canRecord).toHaveBeenCalledOnce()
  expect(activeMeeting()).toBeNull()
})

it('keeps edits made while the recorder is flushing and removes the last audio and lines', async () => {
  const f = fixture()
  const off: Array<() => void> = []
  const proc = new EventEmitter(), stdin = new PassThrough(), stdout = new PassThrough()
  hookCapture({ dirOf, stopMeeting, onStart: fn => off.push(onMeetingStart(fn)), onStop: fn => off.push(onMeetingStop(fn)),
    start: () => new Capture({ stdin, stdout, on: proc.on.bind(proc), kill: () => true }) })
  try {
    await f.record(call)
    const id = activeMeeting()!.id
    expect(activeCapture()).not.toBeNull()
    f.cancel()
    expect(stdin.read().toString()).toBe('stop\n')
    expect(activeCapture()).toBeNull()
    stopMeeting(id, 'menu') // queued before Cancel, received while flushing
    await Promise.resolve()
    expect(f.changed).not.toHaveBeenCalled()
    store.setNotes(id, { mine: 'Draft saved after Cancel' })
    store.addSegments([{ meetingId: id, track: 'me', startMs: 0, endMs: 10, text: 'Last words', speaker: null }])
    mkdirSync(dirOf(id))
    writeFileSync(join(dirOf(id), 'me.wav'), 'last buffer')
    proc.emit('exit', 0, null)
    await vi.waitFor(() => expect(f.changed).toHaveBeenCalledOnce())
    expect(store.notes(id).mine).toBe('Draft saved after Cancel')
    expect(store.hasRecordingData(id)).toBe(false)
    expect(existsSync(dirOf(id))).toBe(false)
  } finally { off.forEach(fn => fn()) }
})

it.each(['untouched', 'draft', 'written', 'prepared'])('discards only the automatic recording (%s)', async kind => {
  const f = fixture()
  const before = kind === 'prepared' ? prepareMeeting(event) : null
  const saved = vi.fn(), off = onMeetingStopSaved(saved)
  try {
    await f.record(call)
    const id = activeMeeting()!.id
    expect(f.notify).toHaveBeenCalledWith(id, 'Review', true, expect.any(Function))
    if (before) expect(id).toBe(before.id)
    if (kind === 'written') store.setNotes(id, { mine: 'Keep this' })
    if (kind === 'draft') store.noteOpened(id)
    store.addSegments([{ meetingId: id, track: 'me', startMs: 0, endMs: 5, text: 'Discard this', speaker: null }])
    mkdirSync(dirOf(id))
    writeFileSync(join(dirOf(id), 'me.wav'), 'audio')
    f.cancel()
    expect(activeMeeting()).toBeNull()
    await vi.waitFor(() => expect(f.changed).toHaveBeenCalledWith(id))
    expect(saved).not.toHaveBeenCalled()
    expect(existsSync(dirOf(id))).toBe(false)
    expect(store.segments(id, { hidden: true })).toEqual([])
    if (kind === 'untouched') expect(store.meeting(id)).toBeUndefined()
    else expect(store.meeting(id)?.state).toBe('prepared')
    if (before) expect(store.meeting(id)?.startedAt).toBe(before.startedAt)
    if (kind === 'written') expect(store.notes(id).mine).toBe('Keep this')
  } finally { off() }
})

it('recovers a cancellation interrupted before audio closed', async () => {
  const f = fixture()
  await f.record(call)
  const id = activeMeeting()!.id
  store.discardRecording(activeMeeting()!, null)
  mkdirSync(dirOf(id))
  store.close()
  store = openStore(join(root, 'test.db'))
  initMeetings(store)
  finishDiscards(store, dirOf)
  expect(store.meeting(id)).toBeUndefined()
  expect(existsSync(dirOf(id))).toBe(false)
})

it('leaves earlier recordings alone and cannot cancel after a manual stop', async () => {
  const f = fixture()
  const old = startMeeting(call)
  stopMeeting(old.id)
  await f.record(call)
  expect(activeMeeting()).toBeNull()
  expect(f.notify).not.toHaveBeenCalled()
  await f.record({ ...call, title: '', event: null, key: 'app:zoom' })
  const id = activeMeeting()!.id
  expect(f.notify.mock.calls[0][1]).toBe('Zoom')
  stopMeeting(id)
  resumeMeeting(id, { part: 1, startMs: 500 })
  f.cancel()
  expect(activeMeeting()?.id).toBe(id)
  stopMeeting(id)
  expect(store.meeting(old.id)?.state).toBe('stopped')
  expect(store.meeting(id)?.state).toBe('stopped')
})

it('does not start without opt-in, permission, readiness or a free recorder', async () => {
  await fixture({}).record(call)
  const f = fixture()
  f.canRecord.mockResolvedValueOnce(false)
  await f.record(call)
  f.ready.mockReturnValueOnce(true).mockReturnValueOnce(false)
  await f.record(call)
  expect(activeMeeting()).toBeNull()
  const manual = startMeeting({ title: 'Other', event: null, app: null })
  await f.record(call)
  expect(activeMeeting()?.id).toBe(manual.id)
  expect(f.notify).not.toHaveBeenCalled()
})

it('records without a popup when notifications are off', async () => {
  const f = fixture({ autoRecordCalls: true, notifyAutoRecording: false })
  await f.record(call)
  expect(activeMeeting()?.app).toBe('Zoom')
  expect(f.notify).not.toHaveBeenCalled()
})

it('discards a failed start even when notification is off and the recorder reports denied mic access', async () => {
  const f = fixture({ autoRecordCalls: true, notifyAutoRecording: false })
  f.checkCapture.mockImplementationOnce(cancel => cancel())
  await f.record(call)
  expect(activeMeeting()).toBeNull()
  await vi.waitFor(() => expect(f.changed).toHaveBeenCalledOnce())
  expect(f.notify).not.toHaveBeenCalled()
  expect(store.meetingForEvent(event.id)).toBeUndefined()
})

it('does not overwrite a prepared note with older audio or transcript', async () => {
  const f = fixture(), { id } = prepareMeeting(event)
  mkdirSync(dirOf(id))
  writeFileSync(join(dirOf(id), 'me.wav'), 'previous recording')
  await f.record(call)
  expect(activeMeeting()).toBeNull()
  expect(existsSync(join(dirOf(id), 'me.wav'))).toBe(true)
  rmSync(dirOf(id), { recursive: true })
  store.addSegments([{ meetingId: id, track: 'me', startMs: 0, endMs: 1, text: 'Previous transcript', speaker: null }])
  await f.record(call)
  expect(activeMeeting()).toBeNull()
  expect(store.segments(id)[0].text).toBe('Previous transcript')
})

it('can show the popup without the reminder line', async () => {
  const f = fixture({ autoRecordCalls: true, recordingReminder: false })
  await f.record(call)
  expect(f.notify).toHaveBeenCalledWith(activeMeeting()!.id, 'Review', false, expect.any(Function))
})
