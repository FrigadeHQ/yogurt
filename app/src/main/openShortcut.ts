import { BrowserWindow, globalShortcut, ipcMain } from 'electron'
import { DEFAULT_SHORTCUT, dictationAvailable, sameShortcut, systemShortcut, type RecordingShortcutSettings } from '../shared/dictation'
import { loadSettings, updateSettings } from './settings'
import { registerShortcut } from './systemShortcut'

/** Open Yogurt from any app: brings the main window forward, the way opening Yogurt again does. No keys until the person picks some. */
export function hookOpenShortcut(d: { settingsFile: string; open(): void }) {
  const available = dictationAvailable(process.platform)
  let registered: string | undefined, picker: BrowserWindow | undefined, taken = false
  const shortcut = () => loadSettings(d.settingsFile).openShortcut ?? ''
  const conflict = (keys: string) => {
    const s = loadSettings(d.settingsFile)
    return [s.dictation?.shortcut ?? DEFAULT_SHORTCUT, s.micShortcut ?? '', s.recordingShortcut ?? ''].some(other => sameShortcut(keys, other, process.platform === 'darwin'))
  }
  const settings = (): RecordingShortcutSettings => ({ available, shortcut: shortcut(), taken })
  const changed = () => {
    for (const win of BrowserWindow.getAllWindows()) if (!win.isDestroyed()) win.webContents.send('open-shortcut:settings-changed')
  }
  const apply = () => {
    const keys = shortcut()
    if (registered && (picker || registered !== keys || conflict(keys))) { globalShortcut.unregister(registered); registered = undefined }
    taken = conflict(keys)
    if (available && keys && !picker && !registered && !taken && !systemShortcut(keys, process.platform === 'darwin')) {
      try { taken = !registerShortcut(keys, () => { if (registered === keys) d.open() }) } catch { taken = true }
      if (!taken) registered = keys
    }
  }
  function leavePicker() {
    picker?.removeListener('blur', endPick); picker?.removeListener('closed', endPick)
    picker = undefined
  }
  function endPick() { leavePicker(); apply(); if (taken) changed() }
  ipcMain.on('open-shortcut:pick', (event, start) => {
    const owner = BrowserWindow.fromWebContents(event.sender)
    if (!owner || (picker && picker !== owner)) return
    if (start === true && owner.isFocused() && !picker) {
      picker = owner; owner.once('blur', endPick); owner.once('closed', endPick); apply()
    } else if (start === false && picker === owner) endPick()
  })
  ipcMain.handle('open-shortcut:settings', settings)
  ipcMain.handle('open-shortcut:set', (_event, value: unknown) => {
    if (!available || typeof value !== 'string' || value.length >= 60 || value && systemShortcut(value, process.platform === 'darwin')) return settings()
    if (conflict(value)) { taken = true; return settings() }
    updateSettings(d.settingsFile, { openShortcut: value || undefined })
    apply(); changed()
    return settings()
  })
  apply()
  return { stop() { leavePicker(); if (registered) globalShortcut.unregister(registered); registered = undefined } }
}
