import { describe, expect, it } from 'vitest'
import { bootHoldMs, BOOT, firstRunPlan, isEssential, missing, nudge, pageBefore, pagesOf, stillNeeded, viaSystemSettings } from '../src/shared/onboarding'
import { capabilities, supportedKinds } from '../src/shared/platform'
import type { PermissionStatus } from '../src/shared/types'

const all = (a: PermissionStatus[keyof PermissionStatus]): PermissionStatus => ({ mic: a, systemAudio: a, calendar: a, notifications: a, accessibility: a })

describe('first run', () => {
  it('offers Granola once on a used computer, even if all permissions are already granted', () => {
    const base = { ask: true, welcomed: false, introSeen: true, status: all('granted'), granola: true }
    expect(firstRunPlan(base)).toEqual({ intro: false, steps: [], granola: true, finish: true })
    expect(firstRunPlan({ ...base, welcomed: true }).granola).toBeUndefined()
    expect(firstRunPlan({ ...base, granola: false }).granola).toBeUndefined()
  })
  it('a new Mac: the intro, then one step per permission, in order, and no open-at-login step', () => {
    const plan = firstRunPlan({ ask: true, welcomed: false, introSeen: false, status: all('unknown') })
    expect(plan.intro).toBe(true)
    expect(plan.steps.map((s) => s.kind)).toEqual(['mic', 'systemAudio', 'calendar', 'notifications', 'accessibility'])
    expect(plan.steps.every((s) => s.status === 'unknown')).toBe(true)
  })
  it('skips what is on, asked already or decided by an organisation; denied ones stay (System Settings)', () => {
    const plan = firstRunPlan({ ask: true, welcomed: false, introSeen: false, status: { mic: 'granted', systemAudio: 'denied', calendar: 'restricted', notifications: 'asked', accessibility: 'unknown' } })
    expect(plan.steps).toEqual([{ kind: 'systemAudio', status: 'denied' }, { kind: 'accessibility', status: 'unknown' }])
  })
  it('nothing after it was shown once, or when this run may not ask', () => {
    expect(firstRunPlan({ ask: true, welcomed: true, introSeen: true, status: all('unknown') })).toEqual({ intro: false, steps: [] })
    expect(firstRunPlan({ ask: false, welcomed: false, introSeen: false, status: all('unknown') })).toEqual({ intro: false, steps: [] })
  })
  it('the intro once: reopened halfway through (say, after a restart for a permission), it goes on with the permissions', () => {
    const plan = firstRunPlan({ ask: true, welcomed: false, introSeen: true, status: { ...all('unknown'), mic: 'granted' } })
    expect(plan.intro).toBe(false)
    expect(plan.steps[0].kind).toBe('systemAudio')
  })
})

describe('first-run pages', () => {
  const fresh = { ask: true, welcomed: false, introSeen: false, status: all('unknown') }
  it('a new Mac: the welcome, one page for every permission, dictation, then the last page', () => {
    const plan = firstRunPlan({ ...fresh, dictation: true })
    expect(pagesOf(plan)).toEqual(['welcome', 'permissions', 'dictation', 'ready'])
    expect(plan.steps.map((s) => s.kind)).toEqual(['mic', 'systemAudio', 'calendar', 'notifications', 'accessibility'])
  })
  it('keeps meeting import with permissions and asks about dictation last', () => {
    expect(pagesOf(firstRunPlan({ ...fresh, dictation: true, granola: true }))).toEqual(['welcome', 'permissions', 'import', 'dictation', 'ready'])
    expect(pagesOf(firstRunPlan({ ...fresh, dictation: true, granola: true, status: all('granted') }))).toEqual(['welcome', 'import', 'dictation', 'ready'])
    expect(pagesOf(firstRunPlan({ ...fresh, granola: true }))).toEqual(['welcome', 'permissions', 'import', 'ready'])
    expect(pagesOf(firstRunPlan({ ...fresh, granola: false }))).not.toContain('import')
  })
  it('the permissions page lists only what is still open, and is left out when nothing is', () => {
    const half = firstRunPlan({ ...fresh, status: { ...all('granted'), systemAudio: 'denied', accessibility: 'unknown' } })
    expect(pagesOf(half)).toContain('permissions')
    expect(half.steps).toEqual([{ kind: 'systemAudio', status: 'denied' }, { kind: 'accessibility', status: 'unknown' }])
    expect(pagesOf(firstRunPlan({ ...fresh, status: all('granted') }))).toEqual(['welcome', 'ready'])
  })
  it('the dictation page shows only where dictation works and has not been answered', () => {
    expect(pagesOf(firstRunPlan(fresh))).not.toContain('dictation')
    expect(pagesOf(firstRunPlan({ ...fresh, dictation: false }))).not.toContain('dictation')
  })
  it('reopened halfway, it goes on without the welcome and always ends on the last page', () => {
    expect(pagesOf(firstRunPlan({ ...fresh, introSeen: true, status: all('granted') }))).toEqual(['ready'])
    expect(pagesOf(firstRunPlan({ ...fresh, introSeen: true, dictation: true }))).toEqual(['permissions', 'dictation', 'ready'])
  })
  it('has no pages once the first run is over, or when this run may not ask', () => {
    expect(pagesOf(firstRunPlan({ ...fresh, welcomed: true, dictation: true, granola: true }))).toEqual([])
    expect(pagesOf(firstRunPlan({ ...fresh, ask: false, dictation: true }))).toEqual([])
  })
  it('Back goes to the page before, and the first page shown has none', () => {
    const pages = pagesOf(firstRunPlan({ ...fresh, dictation: true, granola: true }))
    expect(pageBefore(pages, 'ready')).toBe('dictation')
    expect(pageBefore(pages, 'dictation')).toBe('import')
    expect(pageBefore(pages, 'import')).toBe('permissions')
    expect(pageBefore(pages, 'permissions')).toBe('welcome')
    expect(pageBefore(pages, 'welcome')).toBeUndefined()
    // reopened halfway: the permissions page is first, so it has nowhere to go back to
    expect(pageBefore(pagesOf(firstRunPlan({ ...fresh, introSeen: true })), 'permissions')).toBeUndefined()
  })
  it('Continue waits for the two recording needs, in any order, and for nothing else', () => {
    const { steps } = firstRunPlan(fresh)
    expect(stillNeeded(steps, [])).toEqual(['mic', 'systemAudio'])
    // the calendar answered first: both are still needed
    expect(stillNeeded(steps, ['calendar'])).toEqual(['mic', 'systemAudio'])
    expect(stillNeeded(steps, ['systemAudio', 'notifications'])).toEqual(['mic'])
    // both on: the rows left open are optional and never hold it
    expect(stillNeeded(steps, ['mic', 'systemAudio'])).toEqual([])
    // reopened with both already on: the page has only optional rows, so nothing holds it
    expect(stillNeeded(firstRunPlan({ ...fresh, status: { ...all('unknown'), mic: 'granted', systemAudio: 'granted' } }).steps, [])).toEqual([])
    // one of the two was turned off before: it is on the page, and still needed
    expect(stillNeeded(firstRunPlan({ ...fresh, status: { ...all('granted'), systemAudio: 'denied' } }).steps, [])).toEqual(['systemAudio'])
  })
})

describe('what is essential', () => {
  it('recording needs the mic and the call audio; the rest makes it better', () => {
    expect(['mic', 'systemAudio'].every((k) => isEssential(k as never))).toBe(true)
    expect(['calendar', 'notifications', 'accessibility'].some((k) => isEssential(k as never))).toBe(false)
  })
  it('only System Settings can turn on Accessibility, or anything turned off before', () => {
    expect(viaSystemSettings('accessibility', 'unknown')).toBe(true)
    expect(viaSystemSettings('mic', 'denied')).toBe(true)
    expect(viaSystemSettings('mic', 'unknown')).toBe(false)
    expect(viaSystemSettings('systemAudio', 'unknown')).toBe(false)
  })
})

describe('the Finish setup nudge', () => {
  it('lists what is still off, essential first, never what is on, asked or managed', () => {
    const st: PermissionStatus = { mic: 'granted', systemAudio: 'unknown', calendar: 'denied', notifications: 'asked', accessibility: 'unknown' }
    expect(missing(st)).toEqual([
      { kind: 'systemAudio', status: 'unknown', essential: true },
      { kind: 'accessibility', status: 'unknown', essential: false },
    ])
    expect(missing({ ...all('granted'), calendar: 'restricted' })).toEqual([])
  })
  it('the essential ones before the optional ones, whatever their order in Settings', () => {
    expect(missing({ ...all('granted'), notifications: 'unknown', mic: 'denied' }).map((m) => m.kind)).toEqual(['mic', 'notifications'])
  })
  it('hides when only Calendar is missing, including after an older dismissal', () => {
    for (const calendar of ['unknown', 'denied'] as const) {
      const st = { ...all('granted'), calendar }
      expect(missing(st)).toEqual([])
      expect(nudge(st, [])).toEqual([])
      expect(nudge(st, ['calendar'])).toEqual([])
    }
    expect(missing(all('unknown')).map(m => m.kind)).toEqual(['mic', 'systemAudio', 'notifications', 'accessibility'])
  })
  it('stays away once dismissed, and comes back only when something new is missing', () => {
    const st: PermissionStatus = { ...all('granted'), calendar: 'unknown', accessibility: 'unknown' }
    expect(nudge(st, []).map((m) => m.kind)).toEqual(['accessibility'])
    expect(nudge(st, ['calendar', 'accessibility'])).toEqual([])
    // the mic was turned off later: everything missing is listed again
    expect(nudge({ ...st, mic: 'denied' }, ['calendar', 'accessibility']).map((m) => m.kind)).toEqual(['mic', 'accessibility'])
    expect(nudge(all('granted'), [])).toEqual([])
  })
})

describe('the launch screen', () => {
  it('never shows for a quick start', () => {
    expect(bootHoldMs(0)).toBe(0)
    expect(bootHoldMs(BOOT.showAfterMs - 1)).toBe(0)
  })
  it('once shown, stays long enough to be seen, then goes as soon as the app is ready', () => {
    expect(bootHoldMs(BOOT.showAfterMs)).toBe(BOOT.minShownMs)
    expect(bootHoldMs(BOOT.showAfterMs + 200)).toBe(BOOT.minShownMs - 200)
    expect(bootHoldMs(BOOT.showAfterMs + BOOT.minShownMs + 500)).toBe(0)
  })
})

describe('a computer without a calendar (Windows)', () => {
  const kinds = supportedKinds(capabilities('win32'))
  it('the first run never asks for it, nor for names from calls (UI Automation needs no permission, so it reads as on)', () => {
    const plan = firstRunPlan({ ask: true, welcomed: false, introSeen: false, status: { ...all('unknown'), accessibility: 'granted' }, kinds })
    expect(plan.steps.map((s) => s.kind)).toEqual(['mic', 'systemAudio', 'notifications'])
  })
  it('Finish setup leaves it out of the list', () => {
    const st: PermissionStatus = { ...all('granted'), calendar: 'unknown' }
    expect(missing(st, kinds)).toEqual([])
    expect(nudge(st, [], kinds)).toEqual([])
  })
  it('a Mac is unchanged: its own list is the default', () => {
    const st: PermissionStatus = { ...all('granted'), accessibility: 'unknown' }
    expect(missing(st, supportedKinds(capabilities('darwin'))).map((m) => m.kind)).toEqual(['accessibility'])
    expect(missing(st, supportedKinds(capabilities('darwin')))).toEqual(missing(st))
  })
})

describe('a Linux computer with names from calls', () => {
  const kinds = supportedKinds(capabilities('linux'))
  it('asks for Accessibility too, and Finish setup completes once it is on', () => {
    const plan = firstRunPlan({ ask: true, welcomed: false, introSeen: false, status: all('unknown'), kinds })
    expect(plan.steps.map((s) => s.kind)).toEqual(['mic', 'systemAudio', 'notifications', 'accessibility'])
    // AT-SPI asks nothing, so the permission reads granted without a prompt
    expect(missing({ ...all('granted'), calendar: 'unknown' }, kinds)).toEqual([])
  })
})


describe('the first run on Windows and Linux: a calendar link row, the same form as Settings', () => {
  const kinds = ['mic', 'systemAudio', 'notifications', 'accessibility'] as const
  it('asks for a calendar link when none is connected, as the calendar row', () => {
    const plan = firstRunPlan({ ask: true, welcomed: false, introSeen: true, status: { ...all('granted'), calendar: 'unknown' }, kinds, calendarLink: { linked: false } })
    expect(plan.steps).toEqual([{ kind: 'calendar', status: 'unknown' }])
  })
  it('a connected link (or a Mac, which asks for its own calendar) adds no link step', () => {
    expect(firstRunPlan({ ask: true, welcomed: false, introSeen: true, status: all('granted'), kinds, calendarLink: { linked: true } }).steps).toEqual([])
    expect(firstRunPlan({ ask: true, welcomed: false, introSeen: true, status: { ...all('granted'), calendar: 'unknown' } }).steps.map((s) => s.kind)).toEqual(['calendar'])
  })
})
