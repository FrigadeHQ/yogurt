// A promise connects an existing phone at launch. A factory keeps an unpaired
// Mac idle until the person chooses Pair. A disabled or failed service has no status.
import { ipcMain, shell } from 'electron'
import type { CompanionStatus } from '../../shared/companion'
import type { Companion } from './index'

type Bridge = Pick<Companion, 'status' | 'onStatus' | 'startPairing' | 'cancelPairing' | 'unpair'>
const idle: CompanionStatus = { paired: null, pairing: null, pairingClosed: null, error: null, connected: false, syncing: false }

export function hookCompanion(d: { companion: Promise<Bridge | undefined> | (() => Promise<Bridge | undefined>); send: (s: CompanionStatus) => void }) {
  ipcMain.handle('companion:open-network-settings', async () => {
    // shortcut: the Local Network anchor is unverified; use the parent pane until macOS supports a confirmed anchor.
    if (process.platform === 'darwin') await shell.openExternal('x-apple.systempreferences:com.apple.preference.security')
  })
  const connect = async () => {
    const c = await (typeof d.companion === 'function' ? d.companion() : d.companion)
    c?.onStatus(d.send)
    return c
  }
  const start = () => connect().catch(() => undefined)
  let ready = typeof d.companion === 'function' ? undefined : start()
  ipcMain.handle('companion:status', async () => ready ? (await ready)?.status() ?? null : idle)
  // the code itself is in the status; a failure's reason too (keychain, listen)
  ipcMain.handle('companion:start-pairing', async () => {
    const c = await (ready ??= start())
    if (!c) return { ok: false, status: null }
    try { await c.startPairing(); return { ok: true, status: c.status() } } catch { return { ok: false, status: c.status() } }
  })
  // a failure answers the status as it is, so the window shows what is true rather than an error it can't place
  const change = async (action: 'cancelPairing' | 'unpair') => {
    if (!ready) return idle
    const c = await ready
    await c?.[action]().catch(() => {})
    return c?.status() ?? null
  }
  ipcMain.handle('companion:cancel-pairing', () => change('cancelPairing'))
  ipcMain.handle('companion:unpair', () => change('unpair'))
}
