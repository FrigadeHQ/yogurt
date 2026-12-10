/** the part of a window this needs; a BrowserWindow has it */
type Shielded = { setContentProtection(on: boolean): void; isDestroyed(): boolean }

/**
 * Electron can leave a window out of what other apps capture only on a Mac (NSWindowSharingNone) and on Windows 10
 * 2004 and later (WDA_EXCLUDEFROMCAPTURE). Linux has no such switch, so Settings leaves the option out there.
 */
export const canHideFromScreenShare = (os: string): boolean => os === 'darwin' || os === 'win32'

/**
 * Settings → "Hide Yogurt when sharing your screen" (#292): while on, every Yogurt window (the main one, the pill and
 * notch, the cards, the dictation pill) stays out of screen shares and recordings, and the person still sees it. Off
 * unless turned on. Windows made later follow the setting when they are created; a change reaches the open ones at once.
 */
export function createScreenShareShield(d: { os: string; on: boolean; windows(): Shielded[] }) {
  const can = canHideFromScreenShare(d.os)
  let on = can && d.on
  const apply = (w: Shielded) => { if (!w.isDestroyed()) w.setContentProtection(on) }
  return {
    on: () => on,
    /** a window was just made: left as it is while the setting is off, as before the setting existed */
    created(w: Shielded) { if (on) apply(w) },
    set(value: boolean) {
      if (!can || value === on) return
      on = value
      for (const w of d.windows()) apply(w)
    },
  }
}
