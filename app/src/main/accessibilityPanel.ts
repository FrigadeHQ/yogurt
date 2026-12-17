import { app, nativeImage, screen, type BrowserWindow, type Rectangle } from 'electron'
import { dirname, join } from 'node:path'
import standardIcon from '../renderer/src/assets/app-icons/mac-default.png?inline'
import { floatOverFullScreen } from './float'
import type { HelperWatchProc } from './micWatch'
import { isFake } from './paths'
import { newWindow } from './windows'

const width = 366, height = 66

/** WindowServer and Electron both give global points from the top left. Keep the list clear when there is room below. */
function position(owner: BrowserWindow, frame?: Rectangle) {
  const { workArea: area } = screen.getDisplayMatching(frame ?? owner.getBounds())
  const target = frame ?? area
  const x = target.x + (target.width - width) / 2
  const y = target.y + target.height + 8
  return {
    x: Math.round(Math.max(area.x, Math.min(x, area.x + area.width - width))),
    y: Math.round(Math.max(area.y, Math.min(y, area.y + area.height - height - 12))),
  }
}

/** Never offer the development shell or a file named by a renderer. */
function runningBundle() {
  if (!app.isPackaged || isFake()) return
  const binaries = dirname(app.getPath('exe'))
  const bundle = dirname(dirname(binaries))
  if (bundle.endsWith('.app') && binaries === join(bundle, 'Contents', 'MacOS')) return bundle
}

export function hookAccessibilityPanel(owner: BrowserWindow, onboarding: () => boolean, watch: () => HelperWatchProc) {
  let panel: BrowserWindow | undefined
  const close = () => { if (panel && !panel.isDestroyed()) panel.destroy() }
  owner.on('hide', close)
  owner.on('minimize', close)
  owner.on('closed', close)
  owner.webContents.on('did-start-loading', close)
  owner.webContents.on('render-process-gone', close)

  owner.webContents.ipc.on('permissions:accessibility-panel', (event, show: unknown) => {
    if (event.senderFrame !== owner.webContents.mainFrame) return
    if (show === false) return close()
    const background = process.env.YOGURT_BACKGROUND === '1'
    if (show !== true || panel || !onboarding() || (!background && !owner.isVisible())) return
    const file = runningBundle()
    if (!file && !isFake()) return
    const w = panel = newWindow({
      ...position(owner), width, height, type: 'panel', frame: false, resizable: false, movable: false,
      minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, acceptFirstMouse: true, show: false,
      webPreferences: { preload: join(__dirname, '../preload/index.cjs'), sandbox: false, backgroundThrottling: false },
    })
    floatOverFullScreen(w)
    // System Settings may still be starting. Show at the bottom of the screen if its bounds aren't available.
    let ready = false, placed = !file
    const reveal = () => { if (ready && placed && !background && !w.isDestroyed()) w.showInactive() }
    w.once('ready-to-show', () => { ready = true; reveal() })
    w.once('closed', () => { if (panel === w) panel = undefined })
    w.webContents.once('render-process-gone', () => { if (!w.isDestroyed()) w.destroy() })
    w.webContents.on('will-navigate', e => e.preventDefault())
    if (file) {
      const follow = watch()
      const located = () => { if (!placed) { placed = true; reveal() } }
      const fallback = setTimeout(located, 800)
      w.once('closed', () => { clearTimeout(fallback); follow.stop() })
      const move = (rect?: Rectangle) => {
        if (w.isDestroyed() || owner.isDestroyed()) return
        const valid = rect && [rect.x, rect.y, rect.width, rect.height].every(Number.isFinite) && rect.width > 0 && rect.height > 0
        const { x, y } = position(owner, valid ? rect : undefined)
        w.setPosition(x, y)
        located()
      }
      follow.onExit(() => move())
      follow.onLine(line => {
        let rect: Rectangle
        try { rect = JSON.parse(line) } catch { return }
        move(rect)
      })
      w.webContents.ipc.on('permissions:drag-application', e => {
        if (panel !== w || e.senderFrame !== w.webContents.mainFrame || !onboarding()) return
        const icon = nativeImage.createFromDataURL(standardIcon)
        if (!icon.isEmpty()) w.webContents.startDrag({ file, icon: icon.resize({ width: 38 }) })
      })
    }
    const url = process.env.ELECTRON_RENDERER_URL
    const load = url ? w.loadURL(url + '#accessibility') : w.loadFile(join(__dirname, '../renderer/index.html'), { hash: 'accessibility' })
    void load.catch(() => { if (!w.isDestroyed()) w.destroy() })
  })
}
