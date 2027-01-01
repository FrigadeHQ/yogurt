import { app, BrowserWindow, ipcMain, net, Notification } from 'electron'
import type { AppUpdater } from 'electron-updater'
import { t } from '../shared/i18n'
import type { UpdateStatus } from '../shared/types'
import { autoUpdateOn, loadSettings, updateSettings } from './settings'

const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS
/** how often a running copy asks itself whether today's check is due */
const TICK_MS = 15 * 60 * 1000

/**
 * Each copy fetches latest*.yml about once per UTC day, so the release feed's daily downloads roughly count the copies
 * in use (no telemetry). Due when it never checked, on a later UTC day (once this copy's jitter, under an hour, has
 * passed, so copies don't all ask GitHub at midnight), after more than 24 h, or when the saved time is in the future
 * (the clock went back: that time can't be trusted, and waiting for it could mean weeks without updates).
 */
export function updateCheckDue(o: { now: number; last: number | undefined; jitterMs: number; on: boolean }): boolean {
  if (!o.on) return false
  const last = o.last
  if (typeof last !== 'number' || !Number.isFinite(last) || last > o.now || o.now - last >= DAY_MS) return true
  const today = Math.floor(o.now / DAY_MS) * DAY_MS
  return last < today && o.now >= today + Math.min(Math.max(o.jitterMs, 0), HOUR_MS - 1)
}

/** The feed file electron-updater reads on each platform: latest-mac.yml, latest.yml (Windows) or latest-linux.yml. */
export function feedFile(platform: string): string {
  return platform === 'darwin' ? 'latest-mac.yml' : platform === 'win32' ? 'latest.yml' : 'latest-linux.yml'
}

/** The newest release's feed, as GitHub serves it: the same file, and the same download count, as the updater's own check. */
export const feedUrl = (platform: string): string => `https://github.com/FrigadeHQ/yogurt/releases/latest/download/${feedFile(platform)}`

/**
 * Installed copies update themselves from GitHub Releases (latest-mac.yml, latest.yml for the Windows installer,
 * latest-linux.yml). Not while developing, testing, or on a separate profile; on Linux only the AppImage can replace itself.
 * Never in a preview build (preview.yml by hand): it was never released, so there is nothing to look for.
 */
export function updatesOn(o: { packaged: boolean; fake: boolean; profile: boolean; feed: boolean; platform?: string; appImage?: boolean; preview?: boolean }): boolean {
  return o.packaged && !o.fake && !o.profile && o.feed && !o.preview && (o.platform !== 'linux' || !!o.appImage)
}

/** preview.yml marks a build made by hand (not for a release) in the packaged package.json */
export const isPreviewBuild = (packageJson: string): boolean => {
  try { return JSON.parse(packageJson).yogurtPreview === true } catch { return false }
}

let updater: AppUpdater | undefined
// app.quit() starts an asynchronous save and can be vetoed. Keep the request open until the outcome is known.
let installOnQuit: { finish(result: boolean | 'blocked'): void; blocked(): boolean; installing: boolean } | undefined
export const restartRequested = () => !!installOnQuit
export function cancelUpdateRestart() { installOnQuit?.finish('blocked') }

/** Install and reopen only for an explicit restart from the sidebar or Settings. */
export function finishQuit(): boolean {
  if (!installOnQuit || !updater) { app.quit(); return true }
  // A session can begin while notes and recorder files are being saved.
  const request = installOnQuit
  if (request.blocked()) { cancelUpdateRestart(); return false }
  request.installing = true
  try { updater.quitAndInstall(true, true) }
  catch (error) { request.finish(false); throw error }
  return true
}

/**
 * Settings → Updates: the version, what the updater is doing, the on/off switch, and Restart Yogurt once a version is ready.
 * available: false in a build that never updates (see updatesOn); Settings then shows only the version.
 * Both restart controls use the same live-session check as the restart handler.
 */
export async function hookUpdates(d: {
  file: string; available: boolean; recording(): boolean; resuming?(): boolean; dictating?(): boolean
  onActivityChange?(refresh: () => void): void
  onInstallError?(): void
  quitting?(): boolean
  /** started by an AI app and not opened yet: no notification (#147) */
  quiet?(): boolean
  /** fake mode: a download that finishes immediately in tests and after opening in preview */
  fake?: { version: string; restarted(): void; preview?: { onceShown(fn: () => void): void; hide(): void; show(): void } }
  /** tests */
  now?(): number; jitterMs?: number; ping?(url: string): Promise<{ ok: boolean }>
}): Promise<void> {
  const now = d.now ?? Date.now
  const jitterMs = d.jitterMs ?? Math.floor(Math.random() * HOUR_MS)
  let runningVersion = app.getVersion()
  let state: UpdateStatus['state'] = 'idle'
  let next: string | undefined, dismissedVersion: string | undefined
  const restartBlocked = () => d.recording() || d.resuming?.() ? 'recording' : d.dictating?.() ? 'dictation' : undefined
  const status = (): UpdateStatus => {
    const on = autoUpdateOn(loadSettings(d.file))
    return { version: runningVersion, available: d.available || !!d.fake, on, state, next, dismissed: !!next && next === dismissedVersion,
      restartBlocked: state === 'ready' ? restartBlocked() : undefined }
  }
  const set = (s: UpdateStatus['state'], version?: string) => {
    state = s
    if (version) next = version
    const current = status()
    // Restart reminders run inside Resume and dictation. A closing window must not interrupt either.
    for (const w of BrowserWindow.getAllWindows()) {
      if (w.isDestroyed()) continue
      try { w.webContents.send('updates:status', current) }
      catch (error) { console.warn('Could not send update status', error) }
    }
  }
  let cancelPreview: (() => void) | undefined
  d.onActivityChange?.(() => {
    // Even a short session that ends before the timer fires cancels the preview restart.
    if (cancelPreview && restartBlocked()) cancelPreview()
    if (state === 'ready') set(state)
  })

  ipcMain.handle('updates:status', status)
  ipcMain.handle('updates:set', (_e, on: unknown) => {
    if (typeof on !== 'boolean') return status()
    updateSettings(d.file, { autoUpdate: on ? undefined : false })
    // off means off: a version that already downloaded doesn't install on quit either (Restart Yogurt still can)
    if (updater) updater.autoInstallOnAppQuit = on
    if (on) check()
    return status()
  })
  ipcMain.handle('updates:check', () => { check() })
  ipcMain.handle('updates:later', () => {
    if (state !== 'ready' || !next) return
    dismissedVersion = next
    set(state)
  })
  ipcMain.handle('updates:restart', () => {
    if (state !== 'ready') return false
    if (restartBlocked() || restartRequested() || cancelPreview || d.quitting?.()) return 'blocked'
    // fake mode: as if Yogurt came back on the new version
    if (d.fake) {
      const fake = d.fake, preview = fake.preview
      const complete = () => {
        fake.restarted()
        runningVersion = fake.version
        next = undefined
        set('latest')
        return true
      }
      if (!preview) return complete()
      return new Promise<boolean>(resolve => {
        const timer = setTimeout(() => resolve(true), 2000)
        cancelPreview = () => { clearTimeout(timer); resolve(false) }
      }).then(elapsed => {
        cancelPreview = undefined
        if (!elapsed || restartBlocked() || d.quitting?.()) return 'blocked'
        preview.hide()
        setTimeout(() => { if (!d.quitting?.()) preview.show() }, 400)
        return complete()
      })
    }
    return new Promise<boolean | 'blocked'>(resolve => {
      const quitting = () => finish(true)
      const finish = (result: boolean | 'blocked') => {
        app.off('will-quit', quitting)
        installOnQuit = undefined
        resolve(result)
      }
      installOnQuit = { finish, blocked: () => !!restartBlocked(), installing: false }
      app.once('will-quit', quitting)
      try { app.quit() } catch (error) {
        console.error('update restart failed', error)
        finish(false)
      }
    })
  })
  // right away: at start (when due), Check for updates, and turning updates back on
  const check = () => { if (!d.fake && updater && autoUpdateOn(loadSettings(d.file)) && state !== 'ready') updater.checkForUpdates().catch(() => {}) }
  // any feed that arrived counts as the day's check, a click on Check for updates too; a failed one is tried again next tick
  const checked = () => updateSettings(d.file, { lastUpdateCheck: now() })
  // A copy with a version downloaded and waiting for a restart doesn't ask the updater again, so it would drop out of the
  // daily count until it quits. It fetches the same feed file instead, once a day, and nothing changes in the app:
  // no download, no notification, Settings still says Restart Yogurt. Nothing else is sent.
  const ping = d.ping ?? ((url: string) => net.fetch(url, { cache: 'no-store' }))
  let pinging = false
  const pingFeed = () => {
    if (pinging) return
    pinging = true
    ping(feedUrl(process.platform)).then((r) => { if (r.ok) checked() }).catch(() => {}).finally(() => { pinging = false })
  }
  const checkIfDue = () => {
    const s = loadSettings(d.file)
    if (state === 'checking' || !updateCheckDue({ now: now(), last: s.lastUpdateCheck, jitterMs, on: autoUpdateOn(s) })) return
    if (state === 'ready') pingFeed()
    else check()
  }
  if (d.fake) {
    const { version, preview } = d.fake
    if (preview) preview.onceShown(() => setTimeout(() => set('ready', version), 2000))
    else set('ready', version)
    return
  }
  if (!d.available) return

  // loaded here: it reads Electron's app as it loads, which tests don't have
  updater = (await import('electron-updater')).default.autoUpdater
  updater.autoDownload = true
  updater.autoInstallOnAppQuit = autoUpdateOn(loadSettings(d.file))
  updater.logger = null
  updater.on('checking-for-update', () => set('checking'))
  updater.on('update-not-available', () => { checked(); set('latest') })
  updater.on('update-available', (info) => { checked(); set('downloading', info.version) })
  updater.on('update-downloaded', (info) => {
    set('ready', info.version)
    if (!Notification.isSupported() || d.quiet?.()) return
    new Notification({ title: t('Yogurt {version} is ready', { version: info.version }), body: t('It installs the next time you quit Yogurt.') }).show()
  })
  updater.on('error', (err) => {
    // The installer can signal refusal by event instead of throwing. Keep the download ready for retry.
    if (installOnQuit?.installing) {
      console.error('update restart failed', err)
      installOnQuit.finish(false)
      d.onInstallError?.()
      return
    }
    console.warn('checking for a new version failed', err.message)
    set('error')
  })
  setTimeout(checkIfDue, 30_000)
  setInterval(checkIfDue, TICK_MS)
}
