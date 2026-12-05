/** Dictation (Settings → Dictation): press a shortcut in any app, talk, press it again, and Yogurt types what was said */

export type Dictation = { id: string; text: string; at: number; /** how long the person talked */ ms: number }

/**
 * What the pill shows. listening: the words so far; finishing: the last reading; copied: the words are on the
 * clipboard but couldn't be pasted (no Accessibility permission on a Mac, or pasting failed); error: nothing could be read.
 */
export type DictationView =
  | { state: 'listening'; text: string }
  | { state: 'finishing'; text: string }
  | { state: 'copied'; text: string; reason: 'no-permission' | 'failed' }
  | { state: 'error'; text: string }

export type DictationSettings = {
  on: boolean
  /** an Electron accelerator, e.g. CommandOrControl+Shift+Space */
  shortcut: string
  /** the shortcut could not be claimed: another app has it */
  taken: boolean
  /** Mac: Yogurt may press paste in other apps (Accessibility) */
  canPaste: boolean
  /** this computer can dictate (Mac and Windows) */
  available: boolean
}

export const DEFAULT_SHORTCUT = 'CommandOrControl+Shift+Space'

/** Dictation runs on Mac and Windows; Linux is not supported */
export const dictationAvailable = (platform: string): boolean => platform === 'darwin' || platform === 'win32'

/**
 * A key press in the shortcut field as an Electron accelerator: at least one modifier and one other key; none while
 * only modifiers are down. mac: Command is the Mac's ⌘ (CommandOrControl stays portable across both).
 */
export function acceleratorOf(e: { key: string; code: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }, mac: boolean): string | null {
  if (['Meta', 'Control', 'Alt', 'Shift', 'CapsLock', 'Fn'].includes(e.key)) return null
  const key = e.code === 'Space' ? 'Space'
    : /^Key[A-Z]$/.test(e.code) ? e.code.slice(3)
    : /^Digit\d$/.test(e.code) ? e.code.slice(5)
    : /^F\d{1,2}$/.test(e.code) ? e.code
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
export function shortcutLabel(accel: string, mac: boolean): string {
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
