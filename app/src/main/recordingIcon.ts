import { app, BrowserWindow, nativeImage, nativeTheme, type NativeImage } from 'electron'
import { join } from 'node:path'
import { activeMeeting, onMeetingChange } from './meeting'
import { onRecordingEvent, recordingPaused } from './capture'
import { onLanguage, t } from '../shared/i18n'
import { macDockRecording } from './notificationBridge'
import { linuxIconTheme } from './linuxIconTheme'
import type { AppIcon } from '../shared/appIcon'
import type { RecordingIndicator } from '../shared/types'

/** One owner for the chosen icon and its recording state. */
export function hookRecordingIcon(d: { show: boolean; appIcon?(): AppIcon; indicator(): RecordingIndicator; window(): BrowserWindow | undefined; os?: string }) {
  const os = d.os ?? process.platform
  if (!d.show || !['darwin', 'win32', 'linux'].includes(os)) return () => {}
  let dockImage: string | null = null
  let dynamicRecording = false
  let linuxDark: boolean | undefined
  const windowImages = new WeakMap<BrowserWindow, string>()
  const images = new Map<string, NativeImage>()
  const image = (name: string) => {
    const cached = images.get(name)
    if (cached) return cached
    const file = app.isPackaged ? join(process.resourcesPath, `${name}.png`) : join(__dirname, '../../resources', `${name}.png`)
    const icon = nativeImage.createFromPath(file)
    if (icon.isEmpty()) throw new Error(`Recording icon could not be loaded: ${file}`)
    images.set(name, icon)
    return icon
  }
  const update = () => {
    const meeting = activeMeeting()
    const recording = d.indicator() === 'off' && !!meeting && !recordingPaused(meeting.id)
    const choice = d.appIcon?.() ?? 'dynamic'
    try {
      if (os === 'darwin') {
        if (!app.dock) return
        const name = choice === 'dynamic' ? null : `app-icons/${choice}${recording ? '-recording' : ''}`
        const marked = choice === 'dynamic' && recording
        if (name !== dockImage) {
          // Electron's native implementation accepts null to restore NSApp's bundle icon.
          if (name === null) (app.dock.setIcon as (image: NativeImage | null) => void)(null)
          else app.dock.setIcon(image(name))
          dockImage = name
        }
        if (!marked && dynamicRecording) { macDockRecording(false); dynamicRecording = false }
        if (marked) { macDockRecording(true); dynamicRecording = true }
      } else {
        const dark = os === 'win32' ? nativeTheme.shouldUseDarkColorsForSystemIntegratedUI : linuxDark ?? nativeTheme.shouldUseDarkColors
        const name = `app-icons/${choice === 'dynamic' ? dark ? 'dynamic-dark' : 'dynamic-light' : choice}${os === 'linux' && recording ? '-recording' : ''}`
        for (const window of BrowserWindow.getAllWindows()) {
          if (window.isDestroyed() || windowImages.get(window) === name) continue
          try { window.setIcon(image(name)); windowImages.set(window, name) }
          catch (error) { console.error('Window icon update failed', error) }
        }
        const window = d.window()
        if (os === 'win32' && window && !window.isDestroyed()) {
          // Windows can recreate the taskbar button on show/restore.
          window.setOverlayIcon(recording ? image('recording-overlay') : null, recording ? t('Yogurt is recording') : '')
        }
      }
    } catch (error) { console.error('Recording icon update failed', error) }
  }
  onMeetingChange(update)
  onRecordingEvent(e => { if (e.t === 'paused') update() })
  onLanguage(update)
  nativeTheme.on('updated', update)
  if (os !== 'darwin') app.on('browser-window-created', update)
  if (os === 'linux') {
    const stop = linuxIconTheme(dark => { linuxDark = dark; update() })
    app.once('will-quit', stop)
  }
  update()
  return update
}
