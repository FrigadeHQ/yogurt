import { afterEach, expect, it, vi } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const handlers = vi.hoisted(() => new Map<string, (...args: any[]) => any>())
vi.mock('electron', () => ({ app: { getPreferredSystemLanguages: () => ['en-US'] }, ipcMain: { handle: (name: string, fn: (...args: any[]) => any) => handlers.set(name, fn) }, BrowserWindow: { getAllWindows: () => [] }, nativeTheme: {} }))
import { loadSettings, saveSettings, updateSettings, type Settings } from '../src/main/settings'
import { createSettingsSync, decline, hasShared, iCloudDrive, offered, portable, readShared, sharedFileIn, startSharing, stopSharing, sync, SYNCED_KEYS, type SettingsSync } from '../src/main/settingsSync'
import { hookPreferences } from '../src/main/preferences'

const dirs: string[] = []
const syncs: SettingsSync[] = []
afterEach(() => {
  syncs.splice(0).forEach(s => s.stop())
  dirs.splice(0).forEach(dir => rmSync(dir, { recursive: true, force: true }))
  handlers.clear()
})
/** two Macs' profiles and one iCloud Drive folder */
function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'yogurt-settings-sync-')); dirs.push(dir)
  const drive = join(dir, 'drive'); mkdirSync(drive)
  return { a: join(dir, 'a.json'), b: join(dir, 'b.json'), drive, shared: sharedFileIn(drive) }
}
const raw = (path: string) => JSON.parse(readFileSync(path, 'utf8'))

const machineBound: Settings = {
  granolaKey: 'k:sealed', granolaConnection: 'k:sealed', granolaResumeAt: 5, openAtLogin: true, showInDock: false, showInMenuBar: false,
  mic: 'BuiltInMicrophoneDevice', recordingShortcut: 'Alt+R', hiddenCalendarIds: ['cal-1'], aiApps: true, aiAppChanges: true,
  autoExport: true, autoExportFolder: '/Users/someone/Notes', keepRecordings: false, recordingsOffAt: 9, welcomed: true, asr: 'whisper',
  calendarLinks: [{ id: '1', name: 'Work', host: 'example.com', url: 'k:sealed' }],
}

it('lives in iCloud Drive’s own folder, in a Yogurt folder of its own', () => {
  expect(iCloudDrive('/Users/someone')).toBe('/Users/someone/Library/Mobile Documents/com~apple~CloudDocs')
  expect(sharedFileIn(iCloudDrive('/Users/someone'))).toBe('/Users/someone/Library/Mobile Documents/com~apple~CloudDocs/Yogurt/settings.json')
})

it('shares only the portable preferences: never secrets, paths, per-Mac choices or AI app access', () => {
  const mine = portable({ ...machineBound, theme: 'dark', language: 'de', spoken: 'multi', summaryLanguage: 'fr', jargon: ['Yogurt', 'yogurt', 7],
    transcriptionTiming: 'after-call', liveTranscript: false, summaryTiming: 'manual', stopWhenCallEnds: false, recordingReminder: false,
    includeRecordingCredit: false, showNextMeeting: false, myName: '  Ada   Lovelace ' })
  expect(mine).toEqual({ theme: 'dark', language: 'de', spoken: 'multi', summaryLanguage: 'fr', jargon: ['Yogurt'], transcriptionTiming: 'after-call',
    liveTranscript: false, summaryTiming: 'manual', stopWhenCallEnds: false, recordingReminder: false, includeRecordingCredit: false, showNextMeeting: false, myName: 'Ada Lovelace' })
  for (const key of Object.keys(machineBound)) expect(SYNCED_KEYS).not.toContain(key)
  expect(SYNCED_KEYS).not.toContain('iCloudSync')
  expect(SYNCED_KEYS).not.toContain('iCloudSyncedAt')
})

it('drops values a hand-edited or newer file has that this Yogurt does not take', () => {
  const { shared } = setup()
  mkdirSync(join(shared, '..'), { recursive: true })
  writeFileSync(shared, JSON.stringify({ version: 1, changedAt: 10, settings: { theme: 'purple', language: 'xx', jargon: 'Yogurt', granolaKey: 'stolen', aiApps: true, showNextMeeting: 'yes', summaryTiming: 'manual' } }))
  expect(readShared(shared)).toEqual({ version: 1, changedAt: 10, settings: { summaryTiming: 'manual' } })
  for (const bad of ['', '{', '[]', JSON.stringify({ version: 2, changedAt: 1, settings: {} }), JSON.stringify({ version: 1, settings: {} }), JSON.stringify({ version: 1, changedAt: 1 })]) {
    writeFileSync(shared, bad)
    expect(readShared(shared)).toBeNull()
  }
})

it('writes nothing while the switch is off', () => {
  const { a, drive, shared } = setup()
  saveSettings(a, { theme: 'dark' })
  expect(sync(a, shared, ['theme'], 100)).toEqual([])
  const s = createSettingsSync({ file: a, drive, changed: vi.fn() }); syncs.push(s)
  updateSettings(a, { theme: 'light' })
  s.check()
  expect(existsSync(shared)).toBe(false)
  expect(loadSettings(a)).toEqual({ theme: 'light' })
})

it('the first Mac shares its own settings; a Mac joining takes them and keeps its own secrets and per-Mac choices', () => {
  const { a, b, shared } = setup()
  saveSettings(a, { ...machineBound, theme: 'dark', jargon: ['Frigade'] })
  expect(startSharing(a, shared, 100)).toEqual([])
  expect(raw(shared)).toEqual({ version: 1, changedAt: 100, settings: { theme: 'dark', jargon: ['Frigade'] } })
  expect(JSON.stringify(raw(shared))).not.toContain('sealed')
  expect(loadSettings(a)).toMatchObject({ iCloudSync: true, iCloudSyncedAt: 100, granolaKey: 'k:sealed' })

  saveSettings(b, { theme: 'light', summaryTiming: 'manual', granolaKey: 'k:other', openAtLogin: false })
  expect(startSharing(b, shared, 200)).toEqual(['theme', 'jargon', 'summaryTiming'])
  expect(loadSettings(b)).toEqual({ theme: 'dark', jargon: ['Frigade'], granolaKey: 'k:other', openAtLogin: false, iCloudSync: true, iCloudSyncedAt: 100, iCloudSyncAsked: true })
  // joining doesn't rewrite the file
  expect(raw(shared).changedAt).toBe(100)
})

it('the newest change wins, in either direction', () => {
  const { a, b, shared } = setup()
  saveSettings(a, { theme: 'dark' }); startSharing(a, shared, 100)
  saveSettings(b, {}); startSharing(b, shared, 110)
  // A changes the summary timing: it goes up, B takes it
  updateSettings(a, { summaryTiming: 'manual' })
  expect(sync(a, shared, ['summaryTiming'], 200)).toEqual([])
  expect(raw(shared)).toMatchObject({ changedAt: 200, settings: { theme: 'dark', summaryTiming: 'manual' } })
  expect(sync(b, shared, [], 210)).toEqual(['summaryTiming'])
  expect(loadSettings(b)).toMatchObject({ theme: 'dark', summaryTiming: 'manual', iCloudSyncedAt: 200 })
  // B goes back to the default theme: removed here, removed there
  updateSettings(b, { theme: undefined })
  sync(b, shared, ['theme'], 300)
  expect(raw(shared).settings).toEqual({ summaryTiming: 'manual' })
  expect(sync(a, shared, [], 310)).toEqual(['theme'])
  expect(loadSettings(a).theme).toBeUndefined()
  // nothing new: nothing changes, nothing is written
  expect(sync(a, shared, [], 400)).toEqual([])
  expect(raw(shared).changedAt).toBe(300)
})

it('a change made here wins over a newer file only for what was changed', () => {
  const { a, b, shared } = setup()
  saveSettings(a, {}); startSharing(a, shared, 100)
  saveSettings(b, {}); startSharing(b, shared, 100)
  // B changed the theme, and A hasn't seen it yet when it changes its language
  updateSettings(b, { theme: 'dark' }); sync(b, shared, ['theme'], 200)
  updateSettings(a, { language: 'de' })
  expect(sync(a, shared, ['language'], 300)).toEqual(['theme'])
  expect(raw(shared)).toEqual({ version: 1, changedAt: 300, settings: { theme: 'dark', language: 'de' } })
  expect(loadSettings(a)).toMatchObject({ theme: 'dark', language: 'de', iCloudSyncedAt: 300 })
})

it('takes another Mac’s change even when that Mac’s clock is behind', () => {
  const { a, b, shared } = setup()
  saveSettings(a, {}); startSharing(a, shared, 1000)
  saveSettings(b, {}); startSharing(b, shared, 1000)
  updateSettings(a, { theme: 'dark' }); sync(a, shared, ['theme'], 2000)
  // B's clock is behind A's: its change still goes after A's, and A takes it
  updateSettings(b, { language: 'de' })
  expect(sync(b, shared, ['language'], 1500)).toEqual(['theme'])
  expect(raw(shared)).toEqual({ version: 1, changedAt: 2001, settings: { theme: 'dark', language: 'de' } })
  expect(sync(a, shared, [], 2100)).toEqual(['language'])
})

it('turning it off keeps this Mac’s settings, leaves the file for the other Macs and stops writing to it', () => {
  const { a, drive, shared } = setup()
  saveSettings(a, { theme: 'dark' })
  const s = createSettingsSync({ file: a, drive, changed: vi.fn() }); syncs.push(s)
  s.set(true)
  expect(s.on()).toBe(true)
  s.set(false)
  expect(s.on()).toBe(false)
  expect(loadSettings(a)).toEqual({ theme: 'dark', iCloudSyncAsked: true })
  updateSettings(a, { theme: 'light' })
  expect(raw(shared).settings).toEqual({ theme: 'dark' })
  expect(loadSettings(a)).toEqual({ theme: 'light', iCloudSyncAsked: true })
})

it('sends a setting changed here up at once, but not one that isn’t synced', () => {
  const { a, drive, shared } = setup()
  saveSettings(a, {})
  const s = createSettingsSync({ file: a, drive, changed: vi.fn() }); syncs.push(s)
  s.set(true)
  const before = raw(shared)
  updateSettings(a, { openAtLogin: true, granolaKey: 'k:sealed' })
  expect(raw(shared)).toEqual(before)
  updateSettings(a, { jargon: ['Yogurt'] })
  expect(raw(shared).settings).toEqual({ jargon: ['Yogurt'] })
})

it('tells the app what another Mac changed, on launch and when checked', () => {
  const { a, b, drive, shared } = setup()
  saveSettings(b, { language: 'fr' }); startSharing(b, shared, 100)
  saveSettings(a, { iCloudSync: true, iCloudSyncedAt: 50 })
  const changed = vi.fn()
  const s = createSettingsSync({ file: a, drive, changed }); syncs.push(s)
  expect(changed).toHaveBeenLastCalledWith(['language'])
  updateSettings(b, { theme: 'dark' }); sync(b, shared, ['theme'], 200)
  s.check()
  expect(changed).toHaveBeenLastCalledWith(['theme'])
  expect(loadSettings(a)).toMatchObject({ language: 'fr', theme: 'dark' })
})

it('the first run asks once when another Mac already shares settings, and takes nothing until the answer is yes', () => {
  const { a, b, drive, shared } = setup()
  saveSettings(a, { theme: 'light' })
  // nothing shared yet: nothing to ask
  expect(offered(a, shared)).toBe(false)
  saveSettings(b, { theme: 'dark', jargon: ['Frigade'] }); startSharing(b, shared, 100)
  expect(offered(a, shared)).toBe(true)
  const s = createSettingsSync({ file: a, drive, changed: vi.fn() }); syncs.push(s)
  // asking takes nothing yet
  expect(s.offered()).toBe(true)
  expect(loadSettings(a)).toEqual({ theme: 'light' })
  // Not now: kept as it is, and not asked again
  s.decline()
  expect(s.offered()).toBe(false)
  expect(loadSettings(a)).toEqual({ theme: 'light', iCloudSyncAsked: true })
  expect(s.on()).toBe(false)
  // the switch in Settings still works later
  s.set(true)
  expect(loadSettings(a)).toMatchObject({ theme: 'dark', jargon: ['Frigade'], iCloudSync: true })
  // a Mac that used the switch is not asked either, even after turning it off
  s.set(false)
  expect(s.offered()).toBe(false)
  // the Mac that shares them is never asked
  expect(offered(b, shared)).toBe(false)
})

it('turning it on with settings already in iCloud: take them, or replace them with this Mac’s', () => {
  const { a, b, shared } = setup()
  expect(hasShared(shared)).toBe(false)
  saveSettings(b, { theme: 'dark', jargon: ['Frigade'] }); startSharing(b, shared, 100)
  expect(hasShared(shared)).toBe(true)
  // replace: this Mac's settings go up whole, and the other Mac takes them
  saveSettings(a, { theme: 'light', summaryTiming: 'manual', granolaKey: 'k:sealed' })
  expect(startSharing(a, shared, 50, 'replace')).toEqual([])
  expect(raw(shared)).toEqual({ version: 1, changedAt: 101, settings: { theme: 'light', summaryTiming: 'manual' } })
  expect(loadSettings(a)).toMatchObject({ theme: 'light', summaryTiming: 'manual', iCloudSync: true, iCloudSyncedAt: 101, granolaKey: 'k:sealed' })
  expect(sync(b, shared, [], 200)).toEqual(['theme', 'jargon', 'summaryTiming'])
  expect(loadSettings(b)).toMatchObject({ theme: 'light', summaryTiming: 'manual' })
  expect(loadSettings(b).jargon).toBeUndefined()
  // take (the default): this Mac uses what is there and writes nothing
  stopSharing(a)
  updateSettings(a, { theme: 'dark' })
  expect(startSharing(a, shared, 300, 'take')).toEqual(['theme'])
  expect(loadSettings(a).theme).toBe('light')
  expect(raw(shared).changedAt).toBe(101)
})

it('the first run includes the iCloud question only for a new profile with another Mac’s settings in iCloud; yes takes them', async () => {
  const { a, b, shared } = setup()
  saveSettings(b, { language: 'de' }); startSharing(b, shared, 100)
  saveSettings(a, {})
  const changed = vi.fn()
  let on = false
  const sync = { available: true, on: () => on, hasShared: () => hasShared(shared), offered: () => !on && offered(a, shared), decline: () => decline(a),
    set: (yes: boolean) => { on = yes; changed(startSharing(a, shared, 200)) } }
  const granted = { mic: 'granted', systemAudio: 'granted', calendar: 'granted', notifications: 'granted', accessibility: 'granted' } as const
  const permissions = { status: async () => granted } as unknown as Parameters<typeof hookPreferences>[0]['permissions']
  const deps = { setShowNextMeeting: vi.fn(), file: a, permissions, ask: true, setLogin: vi.fn(), loginOn: () => false, macName: () => '', relaunch: () => false, setTrayVisible: vi.fn(), setDockVisible: vi.fn(), settingsSync: sync }
  hookPreferences(deps)
  expect(await handlers.get('onboarding:plan')!()).toEqual({ intro: true, steps: [], icloud: true })
  // a profile that finished its first run is never asked
  updateSettings(a, { welcomed: true })
  hookPreferences(deps)
  expect(await handlers.get('onboarding:plan')!()).toEqual({ intro: false, steps: [] })
  updateSettings(a, { welcomed: undefined })
  for (const value of [null, 'yes', 1, undefined]) handlers.get('settings:icloud-offer-answer')!(null, value)
  expect(changed).not.toHaveBeenCalled()
  handlers.get('settings:icloud-offer-answer')!(null, true)
  expect(changed).toHaveBeenCalledWith(['language'])
  expect(loadSettings(a)).toMatchObject({ language: 'de', iCloudSync: true, iCloudSyncAsked: true })
  expect(sync.offered()).toBe(false)
  // a late second answer changes nothing
  handlers.get('settings:icloud-offer-answer')!(null, false)
  expect(loadSettings(a).iCloudSync).toBe(true)
})

it('is not offered without iCloud Drive', () => {
  const { a, drive } = setup()
  saveSettings(a, {})
  for (const missing of [null, join(drive, 'not-there')]) {
    const s = createSettingsSync({ file: a, drive: missing, changed: vi.fn() }); syncs.push(s)
    expect(s.available).toBe(false)
    s.set(true)
    expect(s.on()).toBe(false)
    expect(loadSettings(a)).toEqual({})
  }
})

it('Settings shows the switch only where it is offered and takes only a yes or no', () => {
  const { a } = setup()
  const deps = { setShowNextMeeting: vi.fn(), file: a, permissions: {} as Parameters<typeof hookPreferences>[0]['permissions'], ask: false, setLogin: vi.fn(), loginOn: () => false, macName: () => '', relaunch: () => false, setTrayVisible: vi.fn(), setDockVisible: vi.fn() }
  hookPreferences(deps)
  expect(handlers.get('settings:get')!().iCloudSync).toBeNull()
  let on = false
  const set = vi.fn((yes: boolean) => { on = yes })
  hookPreferences({ ...deps, settingsSync: { available: true, on: () => on, set, hasShared: () => true, offered: () => false, decline: vi.fn() } })
  expect(handlers.get('settings:get')!().iCloudSync).toBe(false)
  expect(handlers.get('settings:icloud-has-shared')!()).toBe(true)
  for (const value of [null, 'true', 1, undefined]) handlers.get('settings:icloud-sync')!(null, value)
  for (const mode of ['overwrite', 1, null]) handlers.get('settings:icloud-sync')!(null, true, mode)
  expect(set).not.toHaveBeenCalled()
  handlers.get('settings:icloud-sync')!(null, true, 'replace')
  expect(set).toHaveBeenCalledWith(true, 'replace')
  expect(handlers.get('settings:get')!().iCloudSync).toBe(true)
})
