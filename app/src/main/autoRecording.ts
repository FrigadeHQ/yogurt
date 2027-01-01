import { existsSync, rmSync } from 'node:fs'
import { t } from '../shared/i18n'
import type { Prompt } from './detect'
import { isId } from './ipcArgs'
import { activeMeeting, discardAction, startMeeting } from './meeting'
import type { Settings } from './settings'
import type { Store } from './store'

/** The directory didn't exist before this capture. Never remove a resumed recording's files. */
export function finishDiscards(store: Store, dirOf: (id: string) => string) {
  for (const { id, preparedAt } of store.pendingDiscards()) {
    if (!isId(id)) continue
    try {
      rmSync(dirOf(id), { recursive: true, force: true })
      store.finishDiscard(id, preparedAt, false)
    } catch (error) {
      // Keep the marker for the next launch. Recovery must not summarize this call.
      console.error('Could not finish pending recording discard', error)
    }
  }
}

export function automaticRecorder(d: {
  store: Store
  dirOf(id: string): string
  settings(): Settings
  ready(): boolean
  canRecord(call: Prompt): Promise<boolean>
  checkCapture(cancel: () => void): void
  notify(id: string, name: string, remind: boolean, cancel: () => void): void
  settle(id: string): Promise<void>
  open(id: string): boolean
  changed(id: string): void
}) {
  const ready = () => !activeMeeting() && d.ready() && d.settings().autoRecordCalls === true
  return async (p: Prompt, current = () => true) => {
    if (!p.app || !ready()) return
    if (!await d.canRecord(p) || !current() || !ready()) return
    const settings = d.settings()
    let preparedAt: number | null = null
    const m = startMeeting({ title: p.title || t('{app} call', { app: p.app }), event: p.event, app: p.app }, note => {
      // A prepared note with leftover audio or lines isn't ours to overwrite or discard.
      if (!isId(note.id) || existsSync(d.dirOf(note.id)) || d.store.hasRecordingData(note.id)) return false
      preparedAt = note.startedAt
      return true
    })
    // A finished note was returned for manual Resume. It never started recording.
    if (activeMeeting()?.id !== m.id) return
    const discard = discardAction(m.id, preparedAt)
    const cancel = () => {
      if (!discard()) return
      void d.settle(m.id).then(() => {
        const current = d.store.meeting(m.id)
        if (current?.state !== 'recording' || current.startedAt !== m.startedAt || activeMeeting()?.id === m.id) return
        rmSync(d.dirOf(m.id), { recursive: true, force: true })
        d.store.finishDiscard(m.id, preparedAt, d.open(m.id))
        d.changed(m.id)
      }).catch(error => console.error('Could not finish discarding automatic recording', error))
    }
    d.checkCapture(cancel)
    if (activeMeeting()?.id === m.id && settings.notifyAutoRecording !== false) {
      d.notify(m.id, p.title || p.app, settings.recordingReminder !== false, cancel)
    }
  }
}
