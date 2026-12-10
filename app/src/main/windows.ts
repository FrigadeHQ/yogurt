import { BrowserWindow, type BrowserWindowConstructorOptions } from 'electron'

let hidden = false
const supported = () => process.platform === 'darwin' || process.platform === 'win32'

/** All window factories use this so later windows inherit the saved capture policy. */
export function newWindow(options: BrowserWindowConstructorOptions): BrowserWindow {
  const win = new BrowserWindow(options)
  if (hidden) win.setContentProtection(true)
  return win
}

/** macOS ScreenCaptureKit can ignore this protection; native menus and notifications remain visible. */
export function hideWhenSharing(on: boolean): void {
  hidden = supported() && on
  if (!supported()) return
  for (const win of BrowserWindow.getAllWindows()) if (!win.isDestroyed()) win.setContentProtection(hidden)
}

export const hiddenWhenSharing = (): boolean => hidden

/**
 * Hide when sharing, only during a call or a Yogurt recording: the Mac keeps a protected window out of screenshots and
 * screen recordings as well as shares, so outside calls they show Yogurt. A call is a call app on the mic, whatever call
 * detection or the calendar say. It turns protection on at the first reading that sees it, and off once it has been off
 * the mic for graceMs (a mute or a new headset lets go for a moment). A recording starting or stopping flips it at once.
 * changed: the menu bar icon steps aside meanwhile, since no app can keep it out of a share (macOS 26 draws it).
 */
export function createShareGuard(d: { now(): number; graceMs: number; changed?(on: boolean): void }) {
  let setting = false, recording = false, callAt = -Infinity
  const update = () => {
    const on = setting && (recording || d.now() - callAt < d.graceMs)
    if (on === hidden) return
    hideWhenSharing(on)
    d.changed?.(on)
  }
  return {
    /** Settings' Hide when sharing */
    setting(on: boolean) { setting = supported() && on; update() },
    recording(on: boolean) { recording = on; update() },
    /** a reading of the mic: a call app on it now or not */
    call(onMic: boolean) { if (onMic) callAt = d.now(); update() },
    /** the setting is on: the mic is read for it, and meeting names stay out of the menu bar */
    wanted: () => setting,
  }
}
