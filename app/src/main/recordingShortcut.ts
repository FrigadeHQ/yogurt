import { BrowserWindow, globalShortcut, ipcMain } from 'electron'
import { DEFAULT_SHORTCUT, dictationAvailable, sameShortcut, systemShortcut, type RecordingShortcutSettings } from '../shared/dictation'
import { loadSettings, updateSettings } from './settings'
import { registerShortcut } from './systemShortcut'

export function hookRecordingShortcut(d: { settingsFile: string; recording(): { id: string } | null; start(): unknown; stop(id: string): void }) {
  const available = dictationAvailable(process.platform)
  let registered: string | undefined, picker: BrowserWindow | undefined, taken = false
  let last = -Infinity
  const shortcut = () => loadSettings(d.settingsFile).recordingShortcut ?? ''
  const conflict = (keys: string) => {
    const s = loadSettings(d.settingsFile)
    return [s.dictation?.shortcut ?? DEFAULT_SHORTCUT, s.micShortcut ?? '', s.openShortcut ?? ''].some(other => sameShortcut(keys, other, process.platform === 'darwin'))
  }
  const settings = (): RecordingShortcutSettings => ({ available, shortcut: shortcut(), taken })
  const changed = () => {
    for (const win of BrowserWindow.getAllWindows()) if (!win.isDestroyed()) win.webContents.send('recording-shortcut:settings-changed')
  }
  const apply = () => {
    const keys = shortcut()
    if (registered && (picker || registered !== keys || conflict(keys))) { globalShortcut.unregister(registered); registered = undefined }
    taken = conflict(keys)
    if (available && keys && !picker && !registered && !taken && !systemShortcut(keys, process.platform === 'darwin')) {
      try {
        taken = !registerShortcut(keys, () => {
          if (registered !== keys) return
          // shortcut: one toggle per second filters key repeats; use key-up tracking if longer holds need distinguishing.
          const now = Date.now()
          if (now - last < 1000) return
          last = now
          const meeting = d.recording()
          if (meeting) d.stop(meeting.id)
          else void d.start()
        })
      } catch { taken = true }
      if (!taken) registered = keys
    }
  }
  function leavePicker() {
    picker?.removeListener('blur', endPick); picker?.removeListener('closed', endPick)
    picker = undefined
  }
  function endPick() { leavePicker(); apply(); if (taken) changed() }
  ipcMain.on('recording-shortcut:pick', (event, start) => {
    const owner = BrowserWindow.fromWebContents(event.sender)
    if (!owner || (picker && picker !== owner)) return
    if (start === true && owner.isFocused() && !picker) {
      picker = owner; owner.once('blur', endPick); owner.once('closed', endPick); apply()
    } else if (start === false && picker === owner) endPick()
  })
  ipcMain.handle('recording-shortcut:settings', settings)
  ipcMain.handle('recording-shortcut:set', (_event, value: unknown) => {
    if (!available || typeof value !== 'string' || value.length >= 60 || value && systemShortcut(value, process.platform === 'darwin')) return settings()
    if (conflict(value)) { taken = true; return settings() }
    updateSettings(d.settingsFile, { recordingShortcut: value || undefined })
    apply(); changed()
    return settings()
  })
  apply()
  return { stop() { leavePicker(); if (registered) globalShortcut.unregister(registered); registered = undefined } }
}
