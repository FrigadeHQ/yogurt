import { WebContentsView } from 'electron'
import { iconType } from './siteIcon'
import { isCompanyLogo } from '../shared/directory'

// Decode only in an isolated Chromium renderer, without the app preload, a window or network access.
// Drawing onto a new canvas drops the source bytes, metadata and any extra animation frames.
const draw = `(async () => {
  const bytes = Uint8Array.from(atob(document.body.textContent), c => c.charCodeAt(0))
  const image = await createImageBitmap(new Blob([bytes], { type: document.body.dataset.type }))
  const w = image.width, h = image.height
  if (!w || !h || w > 1024 || h > 1024) { image.close(); return null }
  const scale = Math.min(1, 64 / Math.max(w, h))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(w * scale))
  canvas.height = Math.max(1, Math.round(h * scale))
  const ctx = canvas.getContext('2d')
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
  image.close()
  return canvas.toDataURL('image/png')
})()`

let view: WebContentsView | undefined, idle: NodeJS.Timeout | undefined
function closeDecoder() {
  if (view && !view.webContents.isDestroyed()) view.webContents.close()
  view = undefined
}
async function decode(bytes: Buffer) {
  const type = iconType(bytes)
  if (!type) return null
  clearTimeout(idle)
  if (!view || view.webContents.isDestroyed()) {
    view = new WebContentsView({ webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, partition: 'company-icons' } })
    view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    view.webContents.on('will-navigate', event => event.preventDefault())
  }
  const contents = view.webContents
  // A bitmap can decode without waiting for a hidden document to paint.
  const html = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'"><body data-type="${type}">${bytes.toString('base64')}`
  // Closing a hidden view need not settle loadURL or executeJavaScript. Release the next image too.
  let timer: NodeJS.Timeout
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Image timeout')), 5000)
  })
  try {
    await Promise.race([contents.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html)), timeout])
    const png: unknown = await Promise.race([contents.executeJavaScript(draw), timeout])
    return isCompanyLogo(png) ? png : null
  } catch { closeDecoder(); return null }
  finally { clearTimeout(timer!); if (view) idle = setTimeout(closeDecoder, 5000) }
}

// The automatic queue and explicit edits share one decoder. Never navigate it mid-conversion.
let ready = Promise.resolve()
export function logoImage(bytes: Buffer) {
  const result = ready.then(() => decode(bytes))
  ready = result.then(() => {}, () => {})
  return result
}
