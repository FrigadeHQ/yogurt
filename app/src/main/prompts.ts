import { newWindow } from './windows'
import { BrowserWindow, ipcMain, Notification, screen, nativeTheme } from 'electron'
import { join } from 'node:path'
import type { Prompt } from './detect'
import type { Meeting } from './store'
import type { CalEvent } from './calendar'
import type { PromptAction, PromptView } from '../shared/types'
import { t } from '../shared/i18n'
import { floatingType, floatOverFullScreen } from './float'
import { activeMeeting, onMeetingStop } from './meeting'

const BACKGROUND = process.env.YOGURT_BACKGROUND === '1'
const ACTIONS: readonly string[] = ['cancel-recording', 'join-record', 'take-notes', 'close', 'stop', 'keep-going'] satisfies PromptAction[]
const CARD_WIDTH = 381, MIN_REMINDER = 380, MAX_REMINDER = 520
const FRAME_WAIT_MS = 300

function cardBounds(width: number) {
  const { workArea } = screen.getPrimaryDisplay()
  return { width, height: 60, x: workArea.x + workArea.width - width - 16, y: workArea.y + 12 }
}

/** the card at the top right: small, frameless, on top of everything, appears without taking focus from what the person is doing */
function createCard(kind: PromptView['kind'], os = 'darwin'): BrowserWindow {
  const background = () => nativeTheme.shouldUseDarkColors ? '#29292B' : '#FFFFFF'
  // A Mac: the Take notes card is a non-activating panel like the widget, so clicking it (its X included) never makes
  // Yogurt the active app and brings its window forward. The stop card takes keyboard focus, so it stays a plain window.
  const type = floatingType(os, kind !== 'stop' ? 'panel' : undefined, kind === 'stop')
  const w = newWindow({
    ...(type ? { type } : {}),
    ...cardBounds(kind === 'reminder' ? MAX_REMINDER : kind === 'started' ? 440 : CARD_WIDTH),
    frame: false, resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
    skipTaskbar: true, focusable: kind === 'stop', acceptFirstMouse: true, show: false, hasShadow: true, roundedCorners: true,
    backgroundColor: background(),
    webPreferences: { preload: join(__dirname, '../preload/index.cjs'), sandbox: false, backgroundThrottling: false },
  })
  const appearance = () => { if (!w.isDestroyed()) w.setBackgroundColor(background()) }
  nativeTheme.on('updated', appearance)
  w.once('closed', () => nativeTheme.removeListener('updated', appearance))
  floatOverFullScreen(w)
  if (process.env.ELECTRON_RENDERER_URL) void w.loadURL(`${process.env.ELECTRON_RENDERER_URL}#prompt`)
  else void w.loadFile(join(__dirname, '../renderer/index.html'), { hash: 'prompt' })
  return w
}

/**
 * One floating card for reminders, "Take notes?" and "Stop recording?".
 * Main decides what the buttons mean; this only shows the card and passes the click on.
 */
export function createPrompts(d: {
  /** the call-ended notice notifies only while Yogurt is away; every other prompt is the card alone */
  windowVisible(): boolean
  takeNotes(p: Prompt): void
  stop(meetingId: string): void
  dismissed(key: string): void
  keepGoing(): void
  dismissStop(): void
  /** show a meeting's note (clicking "Call ended") */
  open(meetingId: string): void
  /** the computer the card is made for (a tool window off a Mac) */
  os?: string
}) {
  let card: BrowserWindow | undefined
  let display: 'loading' | 'ready' | 'shown' = 'loading'
  let frame: 'pending' | 'painted' | 'fallback' = 'pending'
  let fallback: ReturnType<typeof setTimeout> | undefined
  let layoutVersion = 0, measuredWidth = MAX_REMINDER
  let view: PromptView | null = null
  let prompt: Prompt | null = null
  let cancelRecording: (() => void) | null = null
  let joinRecord: (() => void) | null = null
  /** the call-ended system notification, while nothing of Yogurt is on screen; kept so its click still arrives */
  let notice: { title: string; body: string; click: () => void; n?: Notification } | null = null

  const close = () => {
    clearTimeout(fallback)
    view = null; prompt = null; joinRecord = null; cancelRecording = null
    if (card && !card.isDestroyed()) card.destroy()
    card = undefined
    notice?.n?.close(); notice = null
  }
  onMeetingStop((m) => {
    if ((view?.kind === 'stop' || view?.kind === 'started') && view.meetingId === m.id) close()
  })
  /** a button on the card */
  const act = (action: PromptAction) => {
    const v = view, p = prompt, join = joinRecord, cancel = cancelRecording
    if (!v || action !== 'close' && !(v.kind === 'reminder' ? action === 'join-record'
      : v.kind === 'started' ? action === 'cancel-recording'
      : v.kind === 'start' ? action === 'take-notes' : action === 'stop' || action === 'keep-going')) return
    close()
    if (v.kind === 'reminder') {
      if (action === 'join-record') join?.()
    } else if (v.kind === 'start') {
      if (action === 'take-notes' && p) d.takeNotes(p)
      else d.dismissed(v.key)
    } else if (v.kind === 'started') {
      if (action === 'cancel-recording' && activeMeeting()?.id === v.meetingId) cancel?.()
    } else if (activeMeeting()?.id === v.meetingId) {
      if (action === 'stop') d.stop(v.meetingId)
      else if (action === 'close') d.dismissStop()
      else if (action === 'keep-going') d.keepGoing()
    }
  }
  const reveal = () => {
    clearTimeout(fallback)
    if (display !== 'ready' || !card || card.isDestroyed()) return
    display = 'shown'
    card.showInactive()
  }
  // Give the card time to fit, but never miss a reminder waiting for its first frame.
  const waitForFrame = () => {
    if (display === 'loading') return
    if (frame === 'painted') return reveal()
    const pending = view
    fallback = setTimeout(() => {
      if (view !== pending || !card || card.isDestroyed()) return
      if (pending?.kind === 'reminder') card.setBounds(cardBounds(MAX_REMINDER))
      frame = 'fallback'
      reveal()
    }, FRAME_WAIT_MS)
  }
  const show = (v: PromptView) => {
    clearTimeout(fallback)
    const reuse = view?.kind === 'reminder' && (v.kind === 'start' || v.kind === 'reminder')
    view = v
    // A frame from the previous reminder must never reveal its replacement.
    layoutVersion++
    measuredWidth = MAX_REMINDER
    if (reuse && card && !card.isDestroyed()) {
      frame = 'pending'
      if (v.kind === 'start') card.setBounds(cardBounds(CARD_WIDTH))
      card.webContents.send('prompt:state', v)
      waitForFrame()
    } else {
      if (card && !card.isDestroyed()) card.destroy()
      display = 'loading'
      frame = v.kind === 'reminder' ? 'pending' : 'painted'
      const next = card = createCard(v.kind, d.os)
      next.on('closed', () => {
        if (card !== next) return
        clearTimeout(fallback)
        card = undefined
      })
      // hidden in tests so no window pops up; the page still runs
      if (!BACKGROUND) next.once('ready-to-show', () => {
        if (card !== next) return
        display = 'ready'
        waitForFrame()
      })
    }
    notice?.n?.close(); notice = null
  }

  ipcMain.handle('prompt:state', () => view)
  ipcMain.handle('prompt:size', (e, key: unknown, width: unknown) => {
    if (!card || card.isDestroyed() || e.sender !== card.webContents || !view || view.kind === 'stop' || view.kind === 'started' || view.key !== key) return
    if (view.kind === 'reminder') {
      if (typeof width !== 'number' || !Number.isFinite(width) || width <= 0) return
      measuredWidth = Math.min(MAX_REMINDER, Math.max(MIN_REMINDER, Math.ceil(width)))
      card.setBounds(cardBounds(measuredWidth))
      frame = 'pending'
    } else if (width !== undefined || frame === 'painted') return
    return ++layoutVersion
  })
  ipcMain.handle('prompt:painted', (e, version: unknown) => {
    if (!card || card.isDestroyed() || e.sender !== card.webContents || version !== layoutVersion) return
    if (frame === 'fallback' && view?.kind === 'reminder') card.setBounds(cardBounds(measuredWidth))
    frame = 'painted'
    reveal()
  })
  ipcMain.handle('prompt:act', (e, action: unknown, reminderKey?: unknown) => {
    // A late click or timeout from a replaced window cannot affect its successor.
    if (!card || card.isDestroyed() || e.sender !== card.webContents) return
    if (reminderKey !== undefined && (view?.kind !== 'reminder' || view.key !== reminderKey)) return
    if (ACTIONS.includes(action as PromptAction)) act(action as PromptAction)
  })

  const offer = (p: Prompt) => {
    if (view?.kind === 'start' && view.key === p.key) return
    prompt = p; joinRecord = null
    show({ kind: 'start', key: p.key, app: p.app, title: p.title })
  }
  return {
    remind(event: CalEvent, accept: () => void) {
      const reminder: PromptView = { kind: 'reminder', key: `${event.id}:${event.start}`, title: event.title, start: event.start, end: event.end }
      prompt = null; joinRecord = accept; show(reminder)
      return (call?: Prompt) => {
        if (view !== reminder) return
        if (call) offer(call)
        else close()
      }
    },
    offer,
    started(meetingId: string, title: string, remind: boolean, cancel: () => void) {
      cancelRecording = cancel
      show({ kind: 'started', meetingId, title, remind })
    },
    askStop(m: Meeting) { cancelRecording = null; prompt = null; show({ kind: 'stop', meetingId: m.id, title: m.title }) },
    hide: close,
    /** the recording stopped by itself because the call ended: no card, a notification while Yogurt is away; clicking it opens the note to resume */
    stopped(m: Meeting) {
      close()
      if (d.windowVisible()) return
      const title = t('Recording stopped when the call ended.'), body = m.title
      const click = () => {
        if (notice?.click !== click) return
        close()
        d.open(m.id)
      }
      notice = { title, body, click }
      if (!BACKGROUND && Notification.isSupported()) {
        const n = new Notification({ title, body, silent: true })
        n.on('click', click)
        n.show()
        notice.n = n
      }
    },
    /** for tests: the call-ended notification (null: none), and a click on it */
    notice: () => (notice ? { title: notice.title, body: notice.body } : null),
    clickNotice: () => notice?.click(),
  }
}
