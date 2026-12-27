import { BrowserWindow, globalShortcut, ipcMain } from 'electron'
import { DEFAULT_SHORTCUT, dictationAvailable, sameShortcut, soloKeyOf } from '../shared/dictation'
import { micIsOff, type MicShortcutSettings } from '../shared/types'
import { recordingMicState, setMicMuted } from './capture'
import { activeMeeting, onMeetingStart, onMeetingStop } from './meeting'
import { loadSettings, updateSettings } from './settings'
import { registerShortcut } from './systemShortcut'

export function hookMicShortcut(settingsFile: string) {
  const available = dictationAvailable(process.platform)
  let registered: string | undefined, picker: BrowserWindow | undefined, taken = false
  const shortcut = () => loadSettings(settingsFile).micShortcut ?? ''
  const conflict = (keys: string) => {
    const s = loadSettings(settingsFile)
    return [s.dictation?.shortcut ?? DEFAULT_SHORTCUT, s.recordingShortcut ?? '', s.openShortcut ?? ''].some(other => sameShortcut(keys, other, process.platform === 'darwin'))
  }
  const settings = (): MicShortcutSettings => ({ shortcut: shortcut(), taken, available })
  const changed = () => {
    for (const win of BrowserWindow.getAllWindows()) if (!win.isDestroyed()) win.webContents.send('mic-shortcut:settings-changed')
  }
  const apply = () => {
    const keys = shortcut(), running = !!activeMeeting()
    if (registered && (picker || !running || registered !== keys || conflict(keys))) {
      globalShortcut.unregister(registered); registered = undefined
    }
    taken = !!keys && conflict(keys)
    if (available && running && keys && !picker && !registered && !taken && !soloKeyOf(keys)) {
      try {
        taken = !registerShortcut(keys, () => {
          if (registered !== keys) return
          const id = activeMeeting()?.id
          const state = id && recordingMicState(id)
          if (id && state) setMicMuted(id, !micIsOff(state), 'shortcut')
        })
      } catch { taken = true }
      if (!taken) registered = keys
    }
  }
  const refresh = () => { apply(); changed() }
  const offStart = onMeetingStart(refresh), offStop = onMeetingStop(refresh)
  function leavePicker() {
    picker?.removeListener('blur', endPick); picker?.removeListener('closed', endPick)
    picker = undefined
  }
  function endPick() { leavePicker(); apply(); if (taken) changed() }
  ipcMain.on('mic-shortcut:pick', (event, start) => {
    const owner = BrowserWindow.fromWebContents(event.sender)
    if (!owner || (picker && picker !== owner)) return
    if (start === true && owner.isFocused() && !picker) {
      picker = owner; owner.once('blur', endPick); owner.once('closed', endPick); apply()
    } else if (start === false && picker === owner) endPick()
  })
  ipcMain.handle('mic-shortcut:settings', settings)
  ipcMain.handle('mic-shortcut:set', (_event, patch: unknown) => {
    const keys = (patch as { shortcut?: unknown } | null)?.shortcut
    if (!available || typeof keys !== 'string' || keys.length >= 60 || soloKeyOf(keys)) return settings()
    if (conflict(keys)) { taken = true; return settings() }
    updateSettings(settingsFile, { micShortcut: keys })
    refresh()
    return settings()
  })
  apply()
  return { stop() { offStart(); offStop(); leavePicker(); if (registered) globalShortcut.unregister(registered); registered = undefined } }
}
