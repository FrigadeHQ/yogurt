import { BrowserWindow, clipboard, ClipboardItem, globalShortcut, ipcMain, screen, shell, systemPreferences } from 'electron'
import { join } from 'node:path'
import { DEFAULT_SHORTCUT, dictationAvailable, heldKeys, type DictationSettings, type DictationView } from '../../shared/dictation'
import { floatingType, floatOverFullScreen } from '../float'
import { loadSettings, updateSettings } from '../settings'
import { isFake } from '../paths'
import { createHistory } from './history'
import { pressPaste, untilReleased } from './paste'
import { createDictation } from './session'

/** the pill's window: room for two lines of words under the shadow (the pill itself is drawn by CSS, see Dictation.tsx) */
const W = 520, H = 132
/** Chromium apps read the clipboard more than once and late: the person's own clipboard comes back after this */
const RESTORE_AFTER_MS = 800

/**
 * Dictation (Settings → Dictation, off until turned on): a shortcut in any app starts listening, the pill shows the words
 * as they come, and the shortcut again types them where the person was. Mac and Windows; never Linux.
 */
export function hookDictation(d: { settingsFile: string; profile: string; read(samples: Float32Array, partial: boolean, signal: AbortSignal, words: string[]): Promise<string>; words(): string[] }) {
  const available = dictationAvailable(process.platform)
  const history = createHistory(join(d.profile, 'dictations.json'))
  let win: BrowserWindow | undefined
  let registered: string | null = null
  let taken = false

  const conf = () => {
    const s = loadSettings(d.settingsFile)
    return { on: available && s.dictation?.on === true, shortcut: s.dictation?.shortcut || DEFAULT_SHORTCUT }
  }
  const canPaste = () => process.platform !== 'darwin' || systemPreferences.isTrustedAccessibilityClient(false)
  const settings = (): DictationSettings => ({ ...conf(), taken, canPaste: canPaste(), available })
  const toSettingsWindows = (channel: string, v?: unknown) => { for (const w of BrowserWindow.getAllWindows()) if (w !== win && !w.isDestroyed()) w.webContents.send(channel, v) }

  const pill = (): BrowserWindow => {
    if (win && !win.isDestroyed()) return win
    win = new BrowserWindow({
      width: W, height: H, show: false, frame: false, transparent: true, roundedCorners: false, hasShadow: false, resizable: false, movable: false,
      minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, focusable: false,
      // a Mac panel that never takes focus: the app the person is typing in keeps it, so paste lands there
      type: floatingType(process.platform, 'panel', false),
      webPreferences: { preload: join(__dirname, '../preload/index.cjs'), sandbox: false, backgroundThrottling: false },
    })
    floatOverFullScreen(win)
    win.setIgnoreMouseEvents(true)
    const hash = 'dictation'
    if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(`${process.env.ELECTRON_RENDERER_URL}#${hash}`)
    else void win.loadFile(join(__dirname, '../renderer/index.html'), { hash })
    return win
  }
  const send = (channel: string, v?: unknown) => { if (win && !win.isDestroyed()) win.webContents.send(channel, v) }

  /** the clipboard holds the words for a moment, paste is pressed in the app in front, then the person's clipboard comes back */
  const type = async (text: string) => {
    // everything on the clipboard now (text, rich text, an image), to put back afterwards
    // (read as plain data: this Electron won't write back the items read() returns)
    const saved = await clipboard.read().then((items) => Promise.all(items.map(async (item) =>
      Object.fromEntries(await Promise.all(item.types.map(async (type) => [type, await item.getType(type)] as const)))))).catch(() => [])
    await clipboard.writeText(text)
    const r = await pressPaste()
    console.info('DICTATION', `paste: ${r}`)
    // not pasted: the words stay on the clipboard so the person can paste them
    if (r === 'pasted') setTimeout(() => {
      void clipboard.readText().then(async (now) => { if (now === text) await (saved.length ? clipboard.write(saved.map((data) => new ClipboardItem(data))) : clipboard.clear()) })
        .catch((e) => console.warn('dictation: putting the clipboard back failed', e))
    }, RESTORE_AFTER_MS)
    return r
  }

  const session = createDictation({
    async read(samples, partial, signal) {
      const t0 = Date.now()
      const text = await d.read(samples, partial, signal, d.words())
      // never the words themselves: how long it took and how much came back
      if (!partial) console.info('DICTATION', `read ${(samples.length / 16000).toFixed(1)} s in ${Date.now() - t0} ms: ${text.length} characters`)
      return text
    },
    words: d.words,
    type,
    show() {
      const w = pill()
      // the screen the person is working on (the mouse is there), a little above the bottom
      const { workArea } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
      w.setBounds({ x: Math.round(workArea.x + (workArea.width - W) / 2), y: Math.round(workArea.y + workArea.height - H - 24), width: W, height: H })
      w.showInactive()
    },
    hide() { if (win && !win.isDestroyed()) win.hide(); globalShortcut.unregister('Escape') },
    listen() {
      // a Mac hands a page without microphone access silence, not an error: ask first (once; System Settings after that)
      if (process.platform === 'darwin') {
        const status = systemPreferences.getMediaAccessStatus('microphone')
        if (status !== 'granted') { console.warn(`dictation: microphone access is ${status}`); void systemPreferences.askForMediaAccess('microphone') }
      }
      send('dictation:listen')
      // escape twice throws the dictation away; only while listening, so the key stays every app's the rest of the time
      if (!globalShortcut.isRegistered('Escape')) globalShortcut.register('Escape', () => session.escape())
    },
    stopListening() {
      send('dictation:stop-listening'); globalShortcut.unregister('Escape')
      if (heard.samples) console.info('DICTATION', `${(heard.samples / 16000).toFixed(1)} s heard, loudest ${heard.peak.toFixed(3)}`)
      heard = { samples: 0, peak: 0 }
    },
    send: (view: DictationView) => send('dictation:view', view),
    save(text, ms) { history.add(text, ms); toSettingsWindows('dictation:history-changed') },
  })

  /** claims the shortcut while dictation is on; another app holding it is said in Settings */
  const apply = () => {
    const c = conf()
    if (registered && (!c.on || registered !== c.shortcut)) { globalShortcut.unregister(registered); registered = null }
    taken = false
    if (c.on && !registered) {
      const keys = heldKeys(c.shortcut, process.platform === 'darwin')
      const pressed = () => {
        const started = !session.active()
        session.press()
        // held, it's push to talk: letting go finishes; a tap leaves it listening for the next press
        if (started && session.active()) void untilReleased(keys).then(() => session.release())
      }
      try { taken = !globalShortcut.register(c.shortcut, pressed) } catch { taken = true }
      if (!taken) registered = c.shortcut
      else console.warn(`dictation: the shortcut ${c.shortcut} is taken by another app`)
      // the pill loads ahead, so the first dictation starts listening at once
      pill()
    }
    if (!c.on && win && !win.isDestroyed() && !session.active()) { win.destroy(); win = undefined }
  }

  ipcMain.handle('dictation:settings', () => settings())
  ipcMain.handle('dictation:set', (_e, patch: unknown) => {
    const p = (patch ?? {}) as { on?: unknown; shortcut?: unknown }
    const now = loadSettings(d.settingsFile).dictation ?? {}
    updateSettings(d.settingsFile, { dictation: {
      ...now,
      ...(typeof p.on === 'boolean' ? { on: p.on } : {}),
      ...(typeof p.shortcut === 'string' && p.shortcut.length < 60 ? { shortcut: p.shortcut } : {}),
    } })
    apply()
    return settings()
  })
  ipcMain.handle('dictation:history', () => history.list())
  ipcMain.handle('dictation:remove', (_e, id: unknown) => { if (typeof id === 'string') history.remove(id); return history.list() })
  ipcMain.handle('dictation:clear', () => { history.clear(); return history.list() })
  ipcMain.handle('dictation:allow-paste', () => {
    if (process.platform !== 'darwin') return true
    // asks once with the Mac's own prompt; after that only System Settings can turn it on
    if (systemPreferences.isTrustedAccessibilityClient(true)) return true
    void shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility')
    return false
  })
  // the pill's microphone: 16 kHz mono floats
  // how much audio came in and how loud, for the log: a page without microphone access gets silence, not an error
  let heard = { samples: 0, peak: 0 }
  ipcMain.on('dictation:audio', (_e, samples: unknown) => {
    if (!(samples instanceof Float32Array)) return
    heard.samples += samples.length
    for (const v of samples) heard.peak = Math.max(heard.peak, Math.abs(v))
    session.audio(samples)
  })
  ipcMain.on('dictation:mic-error', (_e, message: unknown) => {
    console.warn('dictation: the microphone could not be opened', message)
    session.fail()
  })

  // end-to-end tests: a dictation of so many seconds, as if spoken, without a microphone
  if (isFake()) Object.assign(((globalThis as Record<string, unknown>).__fake__ ??= {}) as object, {
    dictate: async (seconds: number) => {
      session.press(); session.release()
      session.audio(new Float32Array(16000 * seconds).fill(0.05))
      await new Promise((r) => setTimeout(r, 900))
      session.press()
    },
    dictationWindow: () => !!win && !win.isDestroyed() && win.isVisible(),
  })

  apply()
  return { apply, stop() { globalShortcut.unregisterAll(); win?.destroy() } }
}
