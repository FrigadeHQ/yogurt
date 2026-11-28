import { randomUUID } from 'node:crypto'
import { app, ipcMain, type BrowserWindow } from 'electron'
import { createMeetingWebhook, meetingWebhookUrl } from './meetingWebhook'
import { loadSettings, updateSettings } from './settings'
import type { MeetingWebhookResult, MeetingWebhookState } from '../shared/types'

export function hookMeetingWebhook(d: Pick<Parameters<typeof createMeetingWebhook>[0], 'store' | 'ready'> & {
  settingsFile: string
  window(): BrowserWindow | undefined
  seal(secret: string): string
  open(secret: string): string
}) {
  const config = () => loadSettings(d.settingsFile).meetingWebhook
  const webhook = createMeetingWebhook({ store: d.store, config, ready: d.ready, openSecret: d.open })
  const state = (): MeetingWebhookState => {
    const saved = config()
    return { url: saved?.url ?? null, includeTranscript: saved?.includeTranscript ?? false, retrying: webhook.retrying() }
  }
  const allowed = (sender: Electron.WebContents) => sender === d.window()?.webContents
  let wasRetrying = webhook.retrying()
  const publish = () => {
    const value = state()
    if (wasRetrying === value.retrying) return
    wasRetrying = value.retrying
    const win = d.window()
    if (win && !win.isDestroyed()) win.webContents.send('meeting-webhook:state', value)
  }

  ipcMain.handle('meeting-webhook:get', e => {
    if (!allowed(e.sender)) throw new Error('Meeting webhook settings are only available in the main window')
    return state()
  })
  ipcMain.handle('meeting-webhook:set', (e, raw: unknown): MeetingWebhookResult => {
    if (!allowed(e.sender)) return { ok: false, error: 'save' }
    if (raw === null) {
      try {
        updateSettings(d.settingsFile, { meetingWebhook: undefined })
        webhook.stop()
        return { ok: true, state: state() }
      } catch { return { ok: false, error: 'save' } }
    }
    if (typeof raw !== 'object' || !raw) return { ok: false, error: 'url' }
    const input = raw as { url?: unknown; secret?: unknown; includeTranscript?: unknown }
    const url = typeof input.url === 'string' ? meetingWebhookUrl(input.url.trim()) : undefined
    if (!url) return { ok: false, error: 'url' }
    const secret = typeof input.secret === 'string' ? input.secret.trim() : ''
    const previous = config()
    const currentSecret = previous?.url === url ? previous.secret : undefined
    if (secret ? secret.length < 16 || secret.length > 512 : !currentSecret) return { ok: false, error: 'secret' }
    const includeTranscript = input.includeTranscript === true
    if (currentSecret && !secret && previous?.includeTranscript === includeTranscript) return { ok: true, state: state() }
    try {
      updateSettings(d.settingsFile, { meetingWebhook: {
        id: randomUUID(), url, secret: secret ? d.seal(secret) : currentSecret!, includeTranscript, enabledAt: Date.now(),
      } })
      webhook.stop()
      return { ok: true, state: state() }
    } catch { return { ok: false, error: 'save' } }
  })

  const timer = setInterval(() => {
    void webhook.tick().then(publish, () => console.warn('meeting webhook: could not check for deliveries'))
  }, 2_000)
  timer.unref()
  app.once('will-quit', () => { clearInterval(timer); webhook.stop() })
}
