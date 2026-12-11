import { existsSync, mkdirSync, readFileSync, renameSync, watch, writeFileSync, type FSWatcher } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { cleanJargon } from '../shared/jargon'
import { isLocale } from '../shared/i18n'
import { isSpoken } from '../shared/spoken'
import { loadSettings, onSettingsUpdated, saveSettings, type Settings } from './settings'

/**
 * Settings → General → Sync settings with iCloud (Mac only, off unless turned on): the preferences below go to one small
 * file in iCloud Drive, and each Mac with the switch on takes the newest. Only these: never keys or sealed secrets, paths,
 * permissions, per-Mac choices (login, Dock, menu bar, mic, shortcuts, calendars) or AI app access, and never meetings.
 * Each value is checked as it comes in, so a file edited by hand or by an older Yogurt can't put anything else in.
 */
const bool = (v: unknown) => (typeof v === 'boolean' ? v : undefined)
const SYNCED = {
  theme: (v: unknown) => (v === 'light' || v === 'dark' ? v : undefined),
  language: (v: unknown) => (isLocale(v) ? v : undefined),
  myName: (v: unknown) => (typeof v === 'string' && v.trim() ? v.replace(/\s+/g, ' ').trim().slice(0, 80) : undefined),
  spoken: (v: unknown) => (isSpoken(v) ? v : undefined),
  summaryLanguage: (v: unknown) => (isLocale(v) ? v : undefined),
  jargon: (v: unknown) => { const j = cleanJargon(v); return j.length ? j : undefined },
  transcriptionTiming: (v: unknown) => (v === 'live' || v === 'after-call' || v === 'manual' ? v : undefined),
  liveTranscript: bool,
  summaryTiming: (v: unknown) => (v === 'after-call' || v === 'manual' ? v : undefined),
  stopWhenCallEnds: bool,
  recordingReminder: bool,
  includeRecordingCredit: bool,
  showNextMeeting: bool,
} satisfies { [K in keyof Settings]?: (v: unknown) => Settings[K] | undefined }

export type SyncedKey = keyof typeof SYNCED
export const SYNCED_KEYS = Object.keys(SYNCED) as SyncedKey[]
export type Synced = Pick<Settings, SyncedKey>
/** the file in iCloud Drive; changedAt: when a Mac last changed it (ms), so the newest wins */
export type Shared = { version: 1; changedAt: number; settings: Synced }

/** iCloud Drive's own folder; it exists only on a Mac signed in to iCloud with iCloud Drive on */
export const iCloudDrive = (home: string = homedir()): string => join(home, 'Library', 'Mobile Documents', 'com~apple~CloudDocs')
export const sharedFileIn = (drive: string): string => join(drive, 'Yogurt', 'settings.json')

/** the synced settings that are set and valid, nothing else */
export function portable(s: Record<string, unknown>): Synced {
  const out: Record<string, unknown> = {}
  for (const k of SYNCED_KEYS) {
    const v = SYNCED[k](s[k])
    if (v !== undefined) out[k] = v
  }
  return out as Synced
}

const same = (a: Synced, b: Synced) => SYNCED_KEYS.every(k => JSON.stringify(a[k]) === JSON.stringify(b[k]))
const differing = (a: Synced, b: Synced) => SYNCED_KEYS.filter(k => JSON.stringify(a[k]) !== JSON.stringify(b[k]))

/** the shared file, or null when it isn't there (yet) or isn't one */
export function readShared(path: string): Shared | null {
  try {
    const raw = JSON.parse(readFileSync(path, 'utf8'))
    if (raw?.version !== 1 || typeof raw.changedAt !== 'number' || !Number.isFinite(raw.changedAt) || typeof raw.settings !== 'object' || !raw.settings) return null
    return { version: 1, changedAt: raw.changedAt, settings: portable(raw.settings) }
  } catch { return null }
}

function writeShared(path: string, shared: Shared) {
  mkdirSync(dirname(path), { recursive: true })
  const tmp = join(dirname(path), '.settings.json.tmp')
  writeFileSync(tmp, JSON.stringify(shared, null, 2) + '\n')
  renameSync(tmp, path)
}

/** this Mac's settings with the synced ones replaced (a synced setting the shared file doesn't have goes back to its default) */
function adopt(file: string, synced: Synced, changedAt: number) {
  const s: Record<string, unknown> = { ...loadSettings(file) }
  for (const k of SYNCED_KEYS) delete s[k]
  saveSettings(file, { ...s, ...synced, iCloudSyncedAt: changedAt } as Settings)
}

/**
 * Bring this Mac and the shared file together. touched: synced settings just changed here, which win over the file.
 * Otherwise the file wins when another Mac changed it since this one last synced; this Mac's settings go up when they
 * differ from a file no other Mac has changed since. A file this Mac didn't write is new to it, whatever the other Mac's
 * clock said. Returns the settings that changed on this Mac.
 */
export function sync(file: string, shared: string, touched: readonly string[] = [], now: number = Date.now()): SyncedKey[] {
  const s = loadSettings(file)
  if (!s.iCloudSync) return []
  const mine = portable(s as Record<string, unknown>)
  const theirs = readShared(shared)
  const newer = !!theirs && theirs.changedAt !== s.iCloudSyncedAt
  // the other Macs' latest, with what was just changed here on top
  const next: Synced = newer ? portable({ ...theirs.settings, ...Object.fromEntries(touched.filter(k => k in SYNCED).map(k => [k, mine[k as SyncedKey]])) }) : mine
  const changed = differing(mine, next)
  if (theirs && same(next, theirs.settings)) {
    if (changed.length || s.iCloudSyncedAt !== theirs.changedAt) adopt(file, next, theirs.changedAt)
    return changed
  }
  const changedAt = Math.max(now, (theirs?.changedAt ?? 0) + 1)
  writeShared(shared, { version: 1, changedAt, settings: next })
  adopt(file, next, changedAt)
  return changed
}

/** Settings another Mac already saved in iCloud Drive: turning it on asks whether to use them or replace them */
export const hasShared = (shared: string): boolean => readShared(shared) !== null

/**
 * Turning it on. take: this Mac uses the settings already in iCloud Drive (the first Mac shares its own, as there are none);
 * replace: this Mac's settings replace them, and the other Macs take them.
 */
export function startSharing(file: string, shared: string, now: number = Date.now(), mode: 'take' | 'replace' = 'take'): SyncedKey[] {
  saveSettings(file, { ...loadSettings(file), iCloudSync: true, iCloudSyncedAt: undefined, iCloudSyncAsked: true })
  if (mode === 'take') return sync(file, shared, [], now)
  const mine = portable(loadSettings(file) as Record<string, unknown>)
  const changedAt = Math.max(now, (readShared(shared)?.changedAt ?? 0) + 1)
  writeShared(shared, { version: 1, changedAt, settings: mine })
  adopt(file, mine, changedAt)
  return []
}

/** Turning it off: this Mac keeps its settings and stops reading or writing the file. The file stays for the other Macs. */
export function stopSharing(file: string) {
  saveSettings(file, { ...loadSettings(file), iCloudSync: undefined, iCloudSyncedAt: undefined, iCloudSyncAsked: true })
}

/**
 * The first run: another Mac already shares settings in iCloud Drive and this one doesn't use them. Yogurt asks once,
 * among the first-run screens, and takes nothing until the person says yes; the switch in Settings does the same later.
 */
export function offered(file: string, shared: string): boolean {
  const s = loadSettings(file)
  return !s.iCloudSync && !s.iCloudSyncAsked && readShared(shared) !== null
}

/** "Not now": not asked again; the switch in Settings stays */
export function decline(file: string) {
  saveSettings(file, { ...loadSettings(file), iCloudSyncAsked: true })
}

export type SettingsSync = { available: boolean; on(): boolean; set(on: boolean, mode?: 'take' | 'replace'): void; hasShared(): boolean; offered(): boolean; decline(): void; check(): void; stop(): void }

/**
 * drive: iCloud Drive's folder, or null where there is none (not a Mac, or iCloud Drive off).
 * changed: synced settings another Mac changed, applied here (theme, language, …) by the caller.
 */
export function createSettingsSync(d: { file: string; drive: string | null; changed(keys: SyncedKey[]): void; log?(msg: string, e?: unknown): void }): SettingsSync {
  const available = !!d.drive && existsSync(d.drive)
  const shared = d.drive ? sharedFileIn(d.drive) : ''
  const on = () => available && loadSettings(d.file).iCloudSync === true
  const run = (f: () => SyncedKey[]) => {
    try { const keys = f(); if (keys.length) d.changed(keys) } catch (e) { d.log?.('settings sync failed', e) }
  }
  let watcher: FSWatcher | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  const unwatch = () => { watcher?.close(); watcher = null; clearTimeout(timer) }
  // iCloud brings another Mac's change by replacing the file; a moment later is enough to read it whole
  const watchFolder = () => {
    if (watcher) return
    try {
      mkdirSync(dirname(shared), { recursive: true })
      watcher = watch(dirname(shared), (_event, name) => {
        if (name && name !== 'settings.json') return
        clearTimeout(timer)
        timer = setTimeout(() => run(() => sync(d.file, shared)), 500)
      })
      watcher.on('error', () => unwatch())
    } catch (e) { d.log?.('could not watch the iCloud Drive folder', e) }
  }
  const stopListening = onSettingsUpdated((path, keys) => {
    if (path !== d.file || !on() || !keys.some(k => k in SYNCED)) return
    run(() => sync(d.file, shared, keys))
  })
  if (on()) { run(() => sync(d.file, shared)); watchFolder() }
  return {
    available,
    on,
    set(yes, mode = 'take') {
      if (!available) return
      if (yes) { run(() => startSharing(d.file, shared, Date.now(), mode)); watchFolder() }
      else { unwatch(); stopSharing(d.file) }
    },
    hasShared: () => available && hasShared(shared),
    offered: () => available && offered(d.file, shared),
    decline() { if (available) decline(d.file) },
    // the window came forward, or the folder changed: another Mac's change shows up even if a watch event was missed
    check() { if (on()) run(() => sync(d.file, shared)) },
    stop() { unwatch(); stopListening() },
  }
}
