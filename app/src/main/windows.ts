import { BrowserWindow, type BrowserWindowConstructorOptions } from 'electron'

let hidden = false

/** All window factories use this so later windows inherit the saved capture policy. */
export function newWindow(options: BrowserWindowConstructorOptions): BrowserWindow {
  const win = new BrowserWindow(options)
  if (hidden) win.setContentProtection(true)
  return win
}

/** macOS ScreenCaptureKit can ignore this protection; native menus and notifications remain visible. */
export function hideWhenSharing(on: boolean): void {
  const supported = process.platform === 'darwin' || process.platform === 'win32'
  hidden = supported && on
  if (!supported) return
  for (const win of BrowserWindow.getAllWindows()) if (!win.isDestroyed()) win.setContentProtection(hidden)
}

export const hiddenWhenSharing = (): boolean => hidden
