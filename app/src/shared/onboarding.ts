import { PERMISSION_KINDS } from '../main/permissions'
import type { Access, OnboardingPlan, OnboardingStep, PermissionKind, PermissionStatus } from './types'

/** Recording needs these two; calendar, notifications and names from calls only make it better */
export const ESSENTIAL: readonly PermissionKind[] = ['mic', 'systemAudio']
export const isEssential = (k: PermissionKind) => ESSENTIAL.includes(k)

/** still something the person can say yes to: not on, not asked already (notifications), not decided by an organisation */
const open = (a: Access) => a === 'unknown' || a === 'denied'

/**
 * The first run: the intro (once, even if Yogurt reopens halfway), the permissions still open (in order, on one page),
 * meeting import, dictation where it hasn't been answered, and the last page that finishes it.
 * ask: whether this run may show it at all (fake mode only when a test sets the permissions).
 * kinds: the permissions this computer has (supportedKinds in platform.ts); a Mac has them all.
 */
export function firstRunPlan(o: { granola?: boolean; ask: boolean; welcomed: boolean; introSeen: boolean; status: PermissionStatus; kinds?: readonly PermissionKind[]
  /** Windows and Linux: the calendar is a calendar link; its row asks for one while none is connected */
  calendarLink?: { linked: boolean }
  /** dictation works here and was neither turned on nor put off (dictationUnanswered) */
  dictation?: boolean }): OnboardingPlan {
  if (!o.ask || o.welcomed) return { intro: false, steps: [] }
  const steps: OnboardingStep[] = (o.kinds ?? PERMISSION_KINDS).filter((k) => open(o.status[k])).map((kind) => ({ kind, status: o.status[kind] }))
  if (o.calendarLink && !o.calendarLink.linked) steps.push({ kind: 'calendar', status: 'unknown' })
  return { intro: !o.introSeen, steps, ...(o.granola && { granola: true }), ...(o.dictation && { dictation: true }), finish: true }
}

/** The first run's pages, in order. Every permission still open shares one page; a finished first run has none. */
export type OnboardingPage = 'welcome' | 'permissions' | 'import' | 'dictation' | 'ready'
export function pagesOf(plan: OnboardingPlan): OnboardingPage[] {
  const pages: (OnboardingPage | false | undefined)[] = [plan.intro && 'welcome', plan.steps.length > 0 && 'permissions', plan.granola && 'import', plan.dictation && 'dictation', plan.finish && 'ready']
  return pages.filter((p): p is OnboardingPage => !!p)
}
/** Where Back goes: the page before this one; nowhere from the first page shown */
export const pageBefore = (pages: readonly OnboardingPage[], page: OnboardingPage): OnboardingPage | undefined => pages[pages.indexOf(page) - 1]

/** What still holds the permissions page's Continue: the rows recording needs that are not on yet. The other rows never hold it. */
export const stillNeeded = (steps: readonly OnboardingStep[], on: readonly PermissionKind[]): PermissionKind[] =>
  steps.filter((s) => isEssential(s.kind) && !on.includes(s.kind)).map((s) => s.kind)

/** Accessibility is only ever turned on in System Settings; anything turned off before can only be turned back on there */
export const viaSystemSettings = (k: PermissionKind, a: Access) => a === 'denied' || k === 'accessibility'

export type Missing = { kind: PermissionKind; status: Access; essential: boolean }
/** Calendar connection lives in the Meetings agenda instead of this checklist. */
export const FINISH_SETUP_KINDS = PERMISSION_KINDS.filter(k => k !== 'calendar')
const finishKinds = (kinds: readonly PermissionKind[]) => FINISH_SETUP_KINDS.filter((k) => kinds.includes(k))
/** what is still off after the first run, the essential ones first */
export function missing(st: PermissionStatus, kinds: readonly PermissionKind[] = PERMISSION_KINDS): Missing[] {
  const list = finishKinds(kinds).filter((k) => open(st[k])).map((kind) => ({ kind, status: st[kind], essential: isEssential(kind) }))
  return [...list.filter((m) => m.essential), ...list.filter((m) => !m.essential)]
}

/** Home's "Finish setup": what is missing, unless the person put away exactly this (or more); something new brings it back */
export function nudge(st: PermissionStatus, dismissed: readonly PermissionKind[], kinds: readonly PermissionKind[] = PERMISSION_KINDS): Missing[] {
  const list = missing(st, kinds)
  return list.every((m) => dismissed.includes(m.kind)) ? [] : list
}

/** The launch screen: only after a short wait, so a quick start never flashes it; once shown, long enough to see */
export const BOOT = { showAfterMs: 300, minShownMs: 700 }
/** how much longer the launch screen stays once the app was ready readyAt ms after the page started */
export function bootHoldMs(readyAt: number): number {
  if (readyAt < BOOT.showAfterMs) return 0
  return Math.max(0, BOOT.showAfterMs + BOOT.minShownMs - readyAt)
}
