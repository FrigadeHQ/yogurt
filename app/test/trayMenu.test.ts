import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { formatTrayTime, hasTrayHost, nextTrayEvent, trayItems, trayLook, trayTitle } from '../src/main/trayMenu'
import { setLanguage, t } from '../src/shared/i18n'
import type { MicsView } from '../src/shared/types'
const now = new Date(2026, 10, 9, 13).getTime()
const event = { id: 'event', title: 'Launch planning', start: now + 3600000, end: now + 7200000, attendees: [], url: 'https://example.com/call' }
const mics: MicsView = { choice: null, using: 'Built-in microphone', defaultName: 'Built-in microphone', devices: [
  { id: 'built-in', name: 'Built-in microphone', isDefault: true }, { id: 'usb', name: 'USB microphone', isDefault: false },
] }
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(now); setLanguage('en') })
afterEach(() => vi.useRealTimers())
it('idle has recording, Ask, disabled empty Recent and navigation in the approved order', () => {
  const items = trayItems(null)
  expect(items.map(i => i.id)).toEqual(['new', 'sep', 'microphone', 'sep', 'ask', 'recent', 'sep', 'open', 'settings', 'sep', 'quit'])
  expect(items[0]).toMatchObject({ label: 'New recording', enabled: true })
  expect(items.find(i => i.id === 'recent')).toMatchObject({ enabled: false, submenu: [] })
  expect(items.find(i => i.id === 'settings')?.accelerator).toBe('Command+,')
})
it('picks an ongoing meeting first and offers Join for a same-day call', () => {
  const personal = { ...event, attendees: [], url: null }
  expect(nextTrayEvent([personal], now)).toBeUndefined()
  expect(nextTrayEvent([{ ...event, end: now }], now)).toBeUndefined()
  expect(nextTrayEvent([event, { ...event, id: 'live', start: now - 1000 }], now)?.id).toBe('live')
  const menu = trayItems(null, event)
  expect(menu.slice(0, 4).map(i => i.id)).toEqual(['next', 'sep', 'join', 'new'])
  expect(menu[0]).toMatchObject({ label: 'Launch planning · 2:00 PM', enabled: false })
  expect(menu[2]).toMatchObject({ label: 'Join and record', enabled: true, eventId: event.id })
})

it('offers a named recording without a call link, before and during the meeting', () => {
  for (const start of [event.start, now - 1000]) {
    const menu = trayItems(null, { ...event, start, url: '  ' })
    expect(menu.slice(0, 4).map(i => i.id)).toEqual(['next', 'sep', 'record', 'new'])
    expect(menu[0]).toMatchObject({ label: start > now ? 'Launch planning · 2:00 PM' : 'Now · Launch planning', enabled: false })
    expect(menu[2]).toMatchObject({ label: 'Record Launch planning', enabled: true, eventId: event.id })
  }
  setLanguage('ja')
  expect(trayItems(null, { ...event, url: null })[2].label).toBe('「Launch planning」を録音')
})
it('recording has pause and Stop; paused has Resume; the next meeting follows Stop, read-only, never with Join, Record or Start', () => {
  const inMinutes = (m: number) => ({ ...event, start: now + m * 60_000, end: now + (m + 30) * 60_000 })
  for (const paused of [false, true]) {
    const items = trayItems({ title: 'Standup', paused }, inMinutes(25))
    expect(items.map(i => i.id)).toEqual(['status', 'pause', 'stop', 'next', 'sep', 'microphone', 'sep', 'ask', 'open', 'recent', 'settings', 'sep', 'quit'])
    expect(items[0]).toMatchObject({ enabled: false, label: `${paused ? 'Paused' : 'Recording'} · Standup` })
    expect(items[1].label).toBe(paused ? 'Resume recording' : 'Pause recording')
    expect(items[2].label).toBe('Stop recording')
    expect(items[3]).toEqual({ id: 'next', label: 'Launch planning · in 25m', enabled: false })
    // nothing next: the menu as before
    expect(trayItems({ title: 'Standup', paused }).map(i => i.id)).toEqual(['status', 'pause', 'stop', 'sep', 'microphone', 'sep', 'ask', 'open', 'recent', 'settings', 'sep', 'quit'])
  }
  // the menu bar title's words: relative within the hour, then the clock, with the date on another day
  const label = (e?: typeof event) => trayItems({ title: 'Standup' }, e).find(i => i.id === 'next')?.label
  expect(label(inMinutes(1))).toBe('Launch planning · in 1m')
  expect(label(inMinutes(60))).toBe('Launch planning · in 1h')
  expect(label(inMinutes(180))).toBe('Launch planning · 4:00 PM')
  const tomorrow = new Date(2026, 10, 10, 9, 30).getTime()
  expect(label({ ...event, start: tomorrow, end: tomorrow + 1_800_000 })).toBe('Launch planning · Nov 10 9:30 AM')
  expect(label({ ...inMinutes(25), title: '  ' })).toBe('Meeting · in 25m')
  setLanguage('fr')
  expect(label(inMinutes(25))).toBe(t('{title} · in {time}', { title: 'Launch planning', time: new Intl.NumberFormat('fr', { style: 'unit', unit: 'minute', unitDisplay: 'narrow' }).format(25) }))
})
it('while recording, next is the first meeting to start after now: never the recording’s own event, nor one already under way', () => {
  const real = { attendees: [{ name: 'Ana', email: null }], url: null }
  // the recording started two minutes early for its own event
  const own = { ...event, ...real, id: 'standup', title: 'Standup', start: now + 120_000, end: now + 900_000 }
  const underway = { ...event, ...real, id: 'offsite', title: 'Offsite', start: now - 3_600_000, end: now + 3_600_000 }
  const planning = { ...event, id: 'planning', start: now + 1_500_000, end: now + 3_300_000 }
  const events = [own, underway, planning]
  expect(nextTrayEvent(events, now)?.id).toBe('offsite') // not recording: an ongoing meeting first, as before
  expect(nextTrayEvent(events, now, { eventId: 'standup' })?.id).toBe('planning')
  // the same meeting copied onto a second calendar is still the recording's own
  expect(nextTrayEvent([{ ...own, id: 'copy', aliases: ['standup'] }, planning], now, { eventId: 'standup' })?.id).toBe('planning')
  // a recording with no calendar event: only meetings under way are left out
  expect(nextTrayEvent(events, now, { eventId: null })?.id).toBe('standup')
  expect(nextTrayEvent([underway], now, { eventId: null })).toBeUndefined()
  // the idle filters still apply: declined, no attendees and no call link, past the seven days
  const far = now + 9 * 86_400_000
  expect(nextTrayEvent([{ ...planning, declined: true }, { ...planning, attendees: [], url: null }, { ...planning, start: far, end: far + 1 }], now, { eventId: null })).toBeUndefined()
})
it.each([null, { title: 'Notes', paused: false }, { title: 'Notes', paused: true }])('puts microphone choices after the recording group for %j', active => {
  const items = trayItems(active, event, [], now, 'darwin', undefined, mics)
  const at = items.findIndex(i => i.id === 'microphone')
  expect(items.slice(at - 2, at + 3).map(i => i.id)).toEqual([active ? 'next' : 'new', 'sep', 'microphone', 'sep', 'ask'])
  expect(items[at]).toMatchObject({ label: 'Microphone', enabled: true, submenu: [
    { id: 'mic:', label: 'Auto', sublabel: 'Built-in microphone', checked: true, enabled: true },
    { id: 'mic:built-in', label: 'Built-in microphone', checked: false, enabled: true },
    { id: 'mic:usb', label: 'USB microphone', checked: false, enabled: true },
  ] })
})
it('checks only the chosen microphone and keeps Auto available without devices', () => {
  const choices = (view?: MicsView) => trayItems(null, undefined, [], now, 'darwin', undefined, view).find(i => i.id === 'microphone')!.submenu!
  expect(choices({ ...mics, choice: 'usb', using: 'USB microphone' }).filter(i => i.checked).map(i => i.id)).toEqual(['mic:usb'])
  expect(choices({ devices: [], choice: null, using: null, defaultName: null })).toEqual([
    { id: 'mic:', label: 'Auto', sublabel: undefined, checked: true, enabled: true },
  ])
  expect(choices()[0].enabled).toBe(false)
})
it.each(['win32', 'linux'])('%s keeps Auto’s resolved device in its label without native subtitles', os => {
  const auto = trayItems(null, undefined, [], now, os, undefined, mics).find(i => i.id === 'microphone')!.submenu![0]
  expect(auto).toMatchObject({ label: 'Auto · Built-in microphone', checked: true })
})
it('Recent keeps the last five by start, with reusable dates and note targets', () => {
  const recent = Array.from({ length: 7 }, (_, i) => ({ id: String(i), title: `Note ${i}`, startedAt: now - i * 86400000 })).reverse()
  const submenu = trayItems(null, undefined, recent).find(i => i.id === 'recent')!.submenu!
  expect(submenu).toHaveLength(5)
  expect(submenu[0]).toMatchObject({ id: 'note:0', label: 'Note 0 · Today' })
  expect(submenu[1].label).toBe('Note 1 · Yesterday')
  expect(submenu[4].label).toBe('Note 4 · Nov 5')
})
it('formats the running timer and names the paused state', () => {
  expect(trayTitle(null)).toBe('')
  expect(trayTitle({ elapsedMs: 723999, paused: false })).toBe('12:03')
  expect(trayTitle({ elapsedMs: 723999, paused: true })).toBe('Paused')
  expect(trayTitle({ elapsedMs: 3661000, paused: false })).toBe('1:01:01')
})

describe('Windows and Linux tray', () => {
  it('Settings shows Ctrl there and ⌘ on a Mac', () => {
    const settings = (os?: string) => trayItems(null, undefined, [], Date.now(), os).find(i => i.id === 'settings')?.accelerator
    expect([settings(), settings('darwin'), settings('win32'), settings('linux')]).toEqual(['Command+,', 'Command+,', 'Ctrl+,', 'Ctrl+,'])
  })
  it('a Mac keeps its template icon and timer title', () => {
    expect(trayLook('darwin', null, 0)).toEqual({ icon: 'tray', template: true, title: '', tooltip: 'Yogurt' })
    expect(trayLook('darwin', { paused: false }, 723000)).toEqual({ icon: 'tray-titled', template: true, title: '12:03', tooltip: 'Yogurt is recording' })
    expect(trayLook('darwin', { paused: true }, 723000)).toEqual({ icon: 'tray-titled', template: true, title: 'Paused', tooltip: 'Recording paused' })
  })
  // Each tooltip change makes Electron's Linux tray send its whole menu again, and GNOME redraws an open menu: a clock in
  // the tooltip made the open menu blink every second while recording (#265). So the Linux tooltip doesn't tick.
  it('on Linux the tooltip of a running recording stays the same from second to second', () => {
    const at = (ms: number) => trayLook('linux', { paused: false }, ms).tooltip
    expect(new Set([at(723000), at(724000), at(3_600_000)]).size).toBe(1)
  })

  it('a Mac shows only the mark while Yogurt’s pill or notch shows the recording: one live timer on screen (Y593)', () => {
    expect(trayLook('darwin', { paused: false, indicatorShown: true }, 723000)).toEqual({ icon: 'tray', template: true, title: '', tooltip: 'Yogurt is recording' })
    expect(trayLook('darwin', { paused: true, indicatorShown: true }, 723000)).toEqual({ icon: 'tray', template: true, title: '', tooltip: 'Recording paused' })
    expect(trayLook('darwin', { paused: false, indicatorShown: false }, 723000).title).toBe('12:03')
    // not recording: the next meeting stays, whatever the indicator
    expect(trayLook('darwin', null, 0, event, now)).toMatchObject({ icon: 'tray-titled', title: 'Launch planning · in 1h' })
    // Windows and Linux show no title, only the tooltip on hover: unchanged
    for (const os of ['win32', 'linux']) expect(trayLook(os, { paused: false, indicatorShown: true }, 723000)).toEqual(trayLook(os, { paused: false }, 723000))
  })
  it('elsewhere a colour icon, a recording one while it records, and the time in the tooltip (no title there)', () => {
    for (const os of ['win32', 'linux']) {
      expect(trayLook(os, null, 0)).toEqual({ icon: 'tray-color', template: false, title: null, tooltip: 'Yogurt' })
      // Linux: no running clock (#265), see the next test
      expect(trayLook(os, { paused: false }, 723000)).toEqual({ icon: 'tray-recording', template: false, title: null, tooltip: os === 'linux' ? 'Yogurt is recording' : '● 12:03' })
      expect(trayLook(os, { paused: true }, 723000)).toEqual({ icon: 'tray-color', template: false, title: null, tooltip: 'Paused' })
    }
  })
  it('Linux has a tray only when a StatusNotifier host answers (GNOME needs its AppIndicator extension)', () => {
    expect(hasTrayHost('method return time=1 sender=org.freedesktop.DBus\n   boolean true\n')).toBe(true)
    expect(hasTrayHost('method return\n   boolean false\n')).toBe(false)
    expect(hasTrayHost('')).toBe(false)
  })
})

describe('idle meeting title', () => {
  const min = 60_000
  it.each([
    [360, '7:00 PM'], [121, '3:01 PM'], [83, '2:23 PM'], [60 + 1 / 60, '2:00 PM'], [60, 'in 1h'], [30, 'in 30m'],
    [5, 'in 5m'], [1, 'in 1m'], [1 / 60, 'in 1m'], [0, 'Now'], [-29, 'Now'], [-30, ''],
  ] as const)('%s minutes until the meeting', (offset, when) => {
    const start = now + offset * min
    const next = nextTrayEvent([{ ...event, start, end: start + 30 * min }], now)
    const line = when === 'Now' ? 'Now · Launch planning' : when ? `Launch planning · ${when}` : ''
    expect(trayLook('darwin', null, 0, next, now)).toMatchObject({ title: line, icon: line ? 'tray-titled' : 'tray' })
    for (const os of ['linux', 'win32']) {
      const look = trayLook(os, null, 0, next, now)
      expect(look.title).toBeNull()
      expect(look.tooltip).toBe(line || trayLook(os, null, 0).tooltip)
    }
  })

  // Settings → General "Hide Yogurt when sharing your screen": the menu bar can't be hidden, so it shows no meeting name
  it.each([
    [360, '7:00 PM'], [30, 'in 30m'], [0, 'Now'], [24 * 60, 'Nov 10 1:00 PM'], [-30, ''],
  ] as const)('names no meeting %s minutes before it while Yogurt hides from screen sharing', (offset, when) => {
    const start = now + offset * min
    const next = nextTrayEvent([{ ...event, start, end: start + 30 * min }], now)
    expect(trayTitle(null, next, now, formatTrayTime, false)).toBe(when)
    expect(trayLook('darwin', null, 0, next, now, formatTrayTime, false)).toMatchObject({ title: when, icon: when ? 'tray-titled' : 'tray' })
    for (const os of ['linux', 'win32']) expect(trayLook(os, null, 0, next, now, formatTrayTime, false).tooltip).toBe(when || 'Yogurt')
    // a recording shows its time either way
    expect(trayLook('darwin', { paused: false }, 723000, undefined, now, formatTrayTime, false).title).toBe('12:03')
    expect(trayLook('win32', { paused: false }, 723000, undefined, now, formatTrayTime, false).tooltip).toBe('● 12:03')
  })

  it('shows the next date after the last meeting ends, through the seventh local date', () => {
    const at = new Date(2026, 10, 19, 17, 15).getTime()
    const meeting = (day: number, hour: number) => {
      const start = new Date(2026, 10, day, hour).getTime()
      return { ...event, title: 'Quarterly review', start, end: start + 30 * min }
    }
    const ended = meeting(19, 16), tomorrow = meeting(20, 9), monday = meeting(23, 14)
    const last = meeting(26, 23), outside = meeting(27, 0)
    expect(nextTrayEvent([ended, outside], at)).toBeUndefined()
    expect(nextTrayEvent([outside, last], at)).toBe(last)
    expect(nextTrayEvent([last, monday], at)).toBe(monday)
    const next = nextTrayEvent([monday, ended, tomorrow], at)
    for (const os of ['darwin', 'linux', 'win32']) {
      const look = trayLook(os, null, 0, next, at)
      expect(look.title ?? look.tooltip).toBe('Quarterly review · Nov 20 9:00 AM')
    }
    const menu = trayItems(null, next, [], at)
    expect(menu[0]).toMatchObject({ id: 'next', label: 'Quarterly review · Nov 20 9:00 AM', enabled: false })
    expect(menu.slice(0, 3).map(i => i.id)).toEqual(['next', 'sep', 'new'])
    expect(trayTitle(null, { ...monday, title: 'W'.repeat(40) }, at)).toBe('W'.repeat(21) + '… · Nov 23 2:00 PM')
  })

  it('keeps a meeting that started yesterday until its actual end', () => {
    const at = new Date(2026, 10, 20, 0, 5).getTime()
    const overnight = { ...event, start: at - 15 * min, end: at + 5 * min }
    expect(trayTitle(null, nextTrayEvent([overnight], at), at)).toBe('Now · Launch planning')
    expect(trayItems(null, overnight, [], at)[2]).toMatchObject({ id: 'join', enabled: true })
  })

  it('uses regional date order and a 24-hour clock', () => {
    const at = new Date(2026, 10, 19, 17).getTime(), start = new Date(2026, 10, 20, 14, 30).getTime()
    const next = { ...event, start, end: start + 30 * min }
    expect(trayTitle(null, next, at, (ms, dated) => formatTrayTime(ms, dated, 'en-GB'))).toBe('Launch planning · 20 Nov 14:30')
    expect(formatTrayTime(start, false, 'en-US', false)).toBe('14:30')
    expect(formatTrayTime(start, false, 'en-GB', true)).toMatch(/2:30\s*pm/i)
  })

  it('reads a system locale with keywords, such as the Mac region override en-US@rg=eszzzz, instead of throwing', () => {
    const start = new Date(2026, 10, 20, 14, 30).getTime()
    expect(formatTrayTime(start, true, 'en-US@rg=eszzzz')).toBe('20 Nov 14:30')
    expect(formatTrayTime(start, false, 'en-US@calendar=gregorian;rg=gbzzzz')).toBe('14:30')
    expect(formatTrayTime(start, false, 'en-US@calendar=gregorian')).toMatch(/2:30\s*pm/i)
  })

  it('keeps the countdown and whole characters when shortening a single-line title', () => {
    const cluster = '👩🏽‍💻'
    const title = (name: string) => trayTitle(null, { ...event, title: name }, now)
    expect(title(cluster.repeat(22))).toBe(cluster.repeat(22) + ' · in 1h')
    expect(title(cluster.repeat(23))).toBe(cluster.repeat(21) + '… · in 1h')
    expect(title('    ')).toBe('Meeting · in 1h')
    expect(title('Weekly\n sync')).toBe('Weekly sync · in 1h')
  })

  it('uses the interface language for the sentence and compact time units', () => {
    setLanguage('zh-TW')
    expect(trayTitle(null, { ...event, start: now + 45 * min }, now).replace(/\s/g, '')).toBe('Launchplanning·45分鐘後')
  })

  it('keeps the recording timer and localized pause label ahead of a live meeting on every platform', () => {
    setLanguage('fr')
    const live = { ...event, start: now }
    for (const paused of [false, true]) {
      expect(trayLook('darwin', { paused }, 754000, live, now).title).toBe(paused ? 'En pause' : '12:34')
      expect(trayLook('win32', { paused }, 754000, live, now).tooltip).toBe(paused ? 'En pause' : '● 12:34')
      expect(trayLook('linux', { paused }, 754000, live, now).tooltip).toBe(paused ? 'En pause' : t('Yogurt is recording'))
    }
  })

  it('omits a declined invitation and stays empty without an eligible event', () => {
    const declined = { ...event, start: now, declined: true }
    expect(nextTrayEvent([declined, event], now)).toBe(event)
    expect(trayTitle(null, nextTrayEvent([declined], now), now)).toBe('')
    expect(trayTitle(null, nextTrayEvent([], now), now)).toBe('')
  })
})
