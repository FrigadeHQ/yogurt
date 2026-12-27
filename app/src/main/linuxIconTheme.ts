import { execFile, spawn } from 'node:child_process'

/** The desktop portal stays independent of an app-only Appearance override. */
export function linuxIconTheme(changed: (dark: boolean) => void) {
  let closed = false, reading = false, again = false, buffer = ''
  const read = () => {
    if (closed) return
    if (reading) { again = true; return }
    reading = true
    execFile('dbus-send', ['--session', '--print-reply', '--reply-timeout=1000', '--dest=org.freedesktop.portal.Desktop', '/org/freedesktop/portal/desktop', 'org.freedesktop.portal.Settings.Read', 'string:org.freedesktop.appearance', 'string:color-scheme'], { timeout: 1500, maxBuffer: 4096 }, (error, stdout) => {
      reading = false
      const value = !error && /\buint32\s+([012])\b/.exec(stdout)?.[1]
      if (!closed && value) changed(value === '1')
      if (again) { again = false; read() }
    })
  }
  const monitor = spawn('dbus-monitor', ['--session', "type='signal',interface='org.freedesktop.portal.Settings',member='SettingChanged'"], { stdio: ['ignore', 'pipe', 'ignore'] })
  monitor.on('error', () => {}) // shortcut: without a Settings portal, Electron's app theme is the fallback; add a desktop backend if needed.
  monitor.stdout.on('data', data => {
    buffer = (buffer + String(data)).slice(-4096)
    if (buffer.includes('org.freedesktop.appearance') && buffer.includes('color-scheme')) { buffer = ''; read() }
  })
  read()
  return () => { closed = true; monitor.kill() }
}
