import { app, nativeImage, type BrowserWindow, type NativeImage } from 'electron'
import { join } from 'node:path'
import { activeMeeting, onMeetingChange } from './meeting'
import { onRecordingEvent, recordingPaused } from './capture'
import { onLanguage, t } from '../shared/i18n'
import type { RecordingIndicator } from '../shared/types'

/** The Dock/taskbar carries the recording mark when the floating indicator is off. */
export function hookRecordingIcon(d: { show: boolean; indicator(): RecordingIndicator; window(): BrowserWindow | undefined; os?: string }) {
  const os = d.os ?? process.platform
  if (!d.show || (os !== 'darwin' && os !== 'win32')) return () => {}
  let dockRecording = false
  // shortcut: dock-recording.png contains the current app icon; regenerate it when the app icon changes.
  const images = new Map<string, NativeImage>()
  const image = (name: string) => {
    const cached = images.get(name)
    if (cached) return cached
    const file = app.isPackaged ? join(process.resourcesPath, `${name}.png`)
      : name === 'dock' ? join(__dirname, '../../build/icons/512x512.png') : join(__dirname, '../../resources', `${name}.png`)
    const icon = nativeImage.createFromPath(file)
    if (icon.isEmpty()) throw new Error(`Recording icon could not be loaded: ${file}`)
    images.set(name, icon)
    return icon
  }
  // null gives the Dock back the app's own icon, so it keeps the look macOS draws for it (light, dark or tinted).
  // A run from source has no app icon of its own (index.ts sets one at start), so it gets the PNG again.
  const appIcon = () => app.isPackaged ? null as unknown as NativeImage : image('dock')
  const update = () => {
    const meeting = activeMeeting()
    const recording = d.indicator() === 'off' && !!meeting && !recordingPaused(meeting.id)
    try {
      if (os === 'darwin') {
        if (!app.dock || recording === dockRecording) return
        app.dock.setIcon(recording ? image('dock-recording') : appIcon())
        dockRecording = recording
      } else {
        const window = d.window()
        if (!window || window.isDestroyed()) return
        // Reapply on show/restore as well: Windows can recreate the taskbar button.
        window.setOverlayIcon(recording ? image('recording-overlay') : null, recording ? t('Yogurt is recording') : '')
      }
    } catch (error) {
      console.error('Recording icon update failed', error)
    }
  }
  onMeetingChange(update)
  onRecordingEvent(e => { if (e.t === 'paused') update() })
  onLanguage(update)
  update()
  return update
}
