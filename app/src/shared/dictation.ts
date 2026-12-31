/** Dictation (Settings → Dictation): press a shortcut in any app, talk, press it again, and Yogurt types what was said */
import { t } from './i18n'

export type Dictation = { id: string; text: string; at: number; /** how long the person talked */ ms: number }

export class MissingDictationModel extends Error {}
export type DictationProblem = 'microphone-blocked' | 'microphone-device' | 'model' | 'read' | 'clipboard'

export type DictationView =
  /** starting: the capsule with its bars at rest while the start sound plays: not listening yet */
  | { state: 'hidden' | 'starting' | 'loading' | 'finishing' | 'pasting' }
  /** words: what has been heard so far, with "Show what you're saying" on (shown, never typed); held: how much of it was there before */
  | { state: 'listening'; words?: string; held?: number; /** the person has stopped talking for now: no more words are on their way */ paused?: boolean }
  | { state: 'error'; problem: DictationProblem; /** available width on the active display, in CSS pixels */ maxWidth?: number }

export type DictationSettings = {
  on: boolean
  playSounds: boolean
  pasteAutomatically: boolean
  restoreClipboard: boolean
  /** Mac: other apps are muted while the mic listens (needs call audio access) */
  muteOthers: boolean
  /** the pill shows the words while they are said */
  showWords: boolean
  /** An Electron accelerator, standalone Mac Fn, or the empty string for an explicitly cleared binding. */
  shortcut: string
  /** the shortcut could not be claimed: another app has it */
  taken: boolean
  fnStatus?: 'ready' | 'permission' | 'unavailable'
  /** Mac: Yogurt may press paste in other apps (Accessibility) */
  canPaste: boolean
  pasteDeferred: boolean
  /** this computer can dictate (Mac and Windows) */
  available: boolean
}

/**
 * A speech model writes the same audio a little differently from one reading to the next ("report", then "Report."):
 * a word is the same word whatever its capitals and punctuation.
 */
const said = (text: string) => text.split(' ').map(word => word.toLowerCase().replace(/[^\p{L}\p{N}]/gu, ''))

/**
 * How much of a new reading was on screen already, in characters: those words stay as they are and the rest comes in.
 * The words both readings have in common, in order, are found wherever each starts (a long take is read from a later
 * or an earlier start each time). Up to the last of them nothing comes in, and a word heard differently after it
 * changes in its place: only words that make the line longer come in.
 */
export function heldWords(shown: string, next: string): number {
  if (!shown) return 0
  const a = said(shown), b = said(next)
  // common[i][j]: how many words a from its word i and b from its word j have in common, in order
  const common = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0))
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--)
    common[i][j] = a[i] === b[j] ? common[i + 1][j + 1] + 1 : Math.max(common[i + 1][j], common[i][j + 1])
  let i = 0, j = 0, lastA = -1, lastB = -1
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { lastA = i++; lastB = j++ }
    else if (common[i + 1][j] >= common[i][j + 1]) i++
    else j++
  }
  const held = lastB + 1 + Math.min(a.length - 1 - lastA, b.length - 1 - lastB)
  return next.split(' ').slice(0, held).join(' ').length
}

/**
 * A new reading says nothing new: all its words are on screen already, in order. Written differently, without the
 * last word, or from a later start, it would only make the words on the pill flash, so the pill keeps what it shows.
 */
export function sameWords(shown: string, next: string): boolean {
  const a = said(shown)
  let i = 0
  return said(next).every((word) => { while (i < a.length && a[i] !== word) i++; return i++ < a.length })
}

/**
 * The dots after the words say more are coming. They rest once the person has been quiet for a second and all they
 * said has been read, so a gap between two words doesn't count. In samples at 16 kHz: so much heard, speech last heard
 * at spokeAt, and the newest finished quick reading reached readTo.
 */
export const wordsPaused = (heard: number, spokeAt: number, readTo: number) => heard - spokeAt >= 16000 && readTo >= spokeAt

export const DEFAULT_SHORTCUT = 'CommandOrControl+Shift+Space'
/** Mac: Control and Option held together with nothing else, the way other dictation apps start it (yogurt-mac fn-watch ctrl-option) */
export const CONTROL_OPTION = 'Control+Option'

export const DICTATION_SHORTCUTS: Readonly<Record<string, readonly string[]>> = {
  darwin: ['Fn', CONTROL_OPTION, 'RightOption', 'RightCommand', DEFAULT_SHORTCUT],
  win32: [DEFAULT_SHORTCUT],
}

/** Dictation runs on Mac and Windows; Linux is not supported */
export const dictationAvailable = (platform: string): boolean => platform === 'darwin' || platform === 'win32'
/** Still to be asked: dictation works here, isn't on, and was never turned on or put off (the first run's page, then the sidebar card) */
export const dictationUnanswered = (s: { dictation?: { on?: boolean }; dictationPromptHidden?: boolean }, platform: string): boolean =>
  dictationAvailable(platform) && s.dictation?.on !== true && !s.dictationPromptHidden

// Stored shortcuts may use native modifier names while the picker uses CommandOrControl.
function shortcutKeys(value: string, mac: boolean): string[] {
  const aliases: Record<string, string> = { commandorcontrol: mac ? 'command' : 'control', cmdorctrl: mac ? 'command' : 'control', cmd: 'command', ctrl: 'control', option: 'alt', meta: 'super', win: 'super', enter: 'return' }
  return value.toLowerCase().split('+').map(key => aliases[key] ?? key)
}
export function sameShortcut(a: string, b: string, mac: boolean): boolean {
  return !!a && !!b && shortcutKeys(a, mac).sort().join('+') === shortcutKeys(b, mac).sort().join('+')
}

export type RecordingShortcutSettings = { shortcut: string; taken: boolean; available: boolean }

const MAC_SYSTEM = ['Command+Shift+3', 'Command+Shift+4', 'Command+Shift+5', 'Command+Shift+Q', 'Command+Control+Q', 'Command+Control+Space', 'Command+Control+F']
/** Recording must not steal typing, common app shortcuts, or the system's screenshot/lock keys. */
export function systemShortcut(accel: string, mac: boolean): boolean {
  const keys = shortcutKeys(accel, mac), key = keys.at(-1)!, mods = keys.slice(0, -1)
  if (mods.some(mod => !['command', 'control', 'alt', 'shift', 'super'].includes(mod)) || new Set(mods).size !== mods.length) return true
  if (!mac && (mods.includes('super') || mods.includes('command'))) return true
  if (/^f(?:[1-9]|1\d|2[0-4])$/.test(key)) return !mac && sameShortcut(accel, 'Alt+F4', mac)
  if (!/^(?:[a-z0-9`\-=\[\]\\;'",./]|space|return|tab)$/.test(key) || mods.length < 2) return true
  if (mac) return !mods.includes('command') && !mods.includes('control') || MAC_SYSTEM.some(keys => sameShortcut(accel, keys, mac))
  return mods.length === 2 && mods.includes('control') && mods.includes('alt')
}

/**
 * A key press in the shortcut field as an Electron accelerator: at least one modifier and one other key; none while
 * only modifiers are down. mac: Command is the Mac's ⌘ (CommandOrControl stays portable across both).
 */
export function acceleratorOf(e: { key: string; code: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }, mac: boolean): string | null {
  if (['Meta', 'Control', 'Alt', 'Shift', 'CapsLock', 'Fn'].includes(e.key)) return null
  const key = e.code === 'Space' ? 'Space'
    : /^Key[A-Z]$/.test(e.code) ? e.code.slice(3)
    : /^Digit\d$/.test(e.code) ? e.code.slice(5)
    : /^F(?:[1-9]|1\d|2[0-4])$/.test(e.code) ? e.code
    : ({ Enter: 'Return', Tab: 'Tab', Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/' } as Record<string, string>)[e.code]
  if (!key) return null
  const mods = [
    (mac ? e.metaKey : e.ctrlKey) && 'CommandOrControl',
    mac && e.ctrlKey && 'Control',
    e.altKey && 'Alt',
    e.shiftKey && 'Shift',
    !mac && e.metaKey && 'Super',
  ].filter(Boolean) as string[]
  // a function key alone is fine; a letter alone would take that letter from every app
  if (!mods.length && !/^F\d/.test(key)) return null
  return [...mods, key].join('+')
}

/** An accelerator as the keys a person sees: ⌘⇧Space on a Mac, Ctrl+Shift+Space elsewhere */
/** Keys that are a shortcut alone on a Mac, watched by the helper (yogurt-mac fn-watch KEY) rather than registered */
const SOLO_KEYS: Record<string, string> = { [CONTROL_OPTION]: 'ctrl-option', Fn: 'fn', RightShift: 'right-shift', RightOption: 'right-option', RightCommand: 'right-command', RightControl: 'right-control' }
export const soloKeyOf = (shortcut: string): string | undefined => SOLO_KEYS[shortcut]
const RIGHT: Record<string, string> = { ShiftRight: 'RightShift', AltRight: 'RightOption', MetaRight: 'RightCommand', ControlRight: 'RightControl' }
const RIGHT_SYMBOL: Record<string, string> = { RightShift: '⇧', RightOption: '⌥', RightCommand: '⌘', RightControl: '⌃' }
/** A right-side modifier let go with nothing else held: a shortcut alone on a Mac (Right Shift, as other dictation apps do) */
export function soloShortcutFrom(e: { code: string; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; metaKey: boolean }, mac: boolean): string | null {
  return mac && RIGHT[e.code] && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey ? RIGHT[e.code] : null
}

/** Control and Option down together with no other modifier, at the second one's key-down: the chord the field records on its key-up */
export function soloChordFrom(e: { key: string; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; metaKey: boolean }, mac: boolean): string | null {
  return mac && (e.key === 'Control' || e.key === 'Alt') && e.ctrlKey && e.altKey && !e.shiftKey && !e.metaKey ? CONTROL_OPTION : null
}

export function shortcutLabel(accel: string, mac: boolean): string {
  if (mac && accel === 'Fn') return 'Fn'
  if (mac && accel === CONTROL_OPTION) return '⌃⌥'
  if (mac && RIGHT_SYMBOL[accel]) return t('Right {key}', { key: RIGHT_SYMBOL[accel] })
  const parts = accel.split('+')
  if (!mac) return parts.map((p) => ({ CommandOrControl: 'Ctrl', Control: 'Ctrl', Super: 'Win' } as Record<string, string>)[p] ?? p).join('+')
  const sym: Record<string, string> = { CommandOrControl: '⌘', Command: '⌘', Control: '⌃', Alt: '⌥', Shift: '⇧' }
  return parts.map((p) => sym[p] ?? (p === 'Space' ? ' Space' : p)).join('').trim()
}

/** The shortcut's modifier keys as the helpers name them (cmd, ctrl, alt, shift, win): while they're down, it's held */
export function heldKeys(accel: string, mac: boolean): string {
  const names: Record<string, string> = { CommandOrControl: mac ? 'cmd' : 'ctrl', Command: 'cmd', Control: 'ctrl', Alt: 'alt', Shift: 'shift', Super: 'win' }
  return accel.split('+').flatMap((k) => names[k] ?? []).join(',')
}

type Area = { x: number; y: number; width: number; height: number }
/**
 * Where the pill window goes: bottom centre of the work area, a little above its edge (the capsule's 38 px offset, less
 * 4 px of transparent inset). Once dragged it keeps that centre and bottom as it grows, inside the same work area, until
 * the next dictation puts it back.
 */
export function pillBounds(area: Area, width: number, height: number, anchor?: { x: number; bottom: number }): Area {
  const x = anchor ? anchor.x - width / 2 : area.x + (area.width - width) / 2
  const y = anchor ? anchor.bottom - height : area.y + area.height - height - 34
  const clamp = (v: number, lo: number, hi: number) => Math.round(Math.min(Math.max(v, lo), Math.max(lo, hi)))
  return { x: clamp(x, area.x, area.x + area.width - width), y: clamp(y, area.y, area.y + area.height - height), width, height }
}
