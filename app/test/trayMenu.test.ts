import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { formatTrayTime, hasTrayHost, nextTrayEvent, trayItems, trayLook, trayTitle } from '../src/main/trayMenu'
import { LOCALES, setLanguage, t } from '../src/shared/i18n'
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
  expect(items.map(i => i.id)).toEqual(['new', 'ask', 'recent', 'microphone', 'sep', 'open', 'settings', 'sep', 'quit'])
  expect(items[0]).toMatchObject({ label: 'New recording', enabled: true })
  expect(items.find(i => i.id === 'recent')).toMatchObject({ enabled: false, submenu: [] })
  expect(items.find(i => i.id === 'settings')?.accelerator).toBe('Command+,')
})
it('picks an ongoing meeting first and puts both call actions directly under the next meeting', () => {
  const personal = { ...event, attendees: [], url: null }
  expect(nextTrayEvent([personal], now)).toBeUndefined()
  expect(nextTrayEvent([{ ...event, end: now }], now)).toBeUndefined()
  expect(nextTrayEvent([event, { ...event, id: 'live', start: now - 1000 }], now)?.id).toBe('live')
  const menu = trayItems(null, [event])
  expect(menu.slice(0, 6).map(i => i.id)).toEqual(['upcoming', 'next', 'join', 'record', 'sep', 'new'])
  expect(menu[0]).toMatchObject({ label: 'Upcoming in 1 h', enabled: false })
  expect(menu[1]).toMatchObject({ label: '2:00 PM · Launch planning', enabled: false })
  expect(menu[2]).toMatchObject({ label: 'Join and record', enabled: true, eventId: event.id })
  expect(menu[3]).toMatchObject({ label: 'Record', enabled: true, eventId: event.id })
})

it('offers Record without a call link, before and during the meeting', () => {
  for (const start of [event.start, now - 1000]) {
    const menu = trayItems(null, [{ ...event, start, url: '  ', attendees: [{ name: 'Guest', email: null }] }])
    expect(menu.slice(0, 5).map(i => i.id)).toEqual(['upcoming', 'next', 'record', 'sep', 'new'])
    expect(menu[0]).toMatchObject({ label: start > now ? 'Upcoming in 1 h' : 'Now', enabled: false })
    expect(menu[2]).toMatchObject({ label: 'Record', enabled: true, eventId: event.id })
  }
  setLanguage('ja')
  expect(trayItems(null, [event])[3].label).toBe(t('Record'))
})
it('keeps recording controls first and the agenda read-only while recording or paused', () => {
  const next = { ...event, start: now + 25 * 60_000 }
  const later = { ...event, id: 'later', title: 'Review' }
  for (const paused of [false, true]) {
    const items = trayItems({ title: 'Standup', paused }, [later, next])
    expect(items.map(i => i.id)).toEqual(['status', 'pause', 'stop', 'sep', 'upcoming', 'next', 'day', 'next', 'sep', 'ask', 'recent', 'microphone', 'sep', 'open', 'settings', 'sep', 'quit'])
    expect(items[0]).toMatchObject({ enabled: false, label: `${paused ? 'Paused' : 'Recording'} · Standup` })
    expect(items[1].label).toBe(paused ? 'Resume recording' : 'Pause recording')
    expect(items[2].label).toBe('Stop recording')
    expect(items[4]).toEqual({ id: 'upcoming', label: 'Upcoming in 25 m', enabled: false })
    expect(items.filter(i => i.id === 'next').every(i => !i.enabled && !i.submenu)).toBe(true)
    expect(trayItems({ title: 'Standup', paused }).map(i => i.id)).toEqual(['status', 'pause', 'stop', 'sep', 'ask', 'recent', 'microphone', 'sep', 'open', 'settings', 'sep', 'quit'])
  }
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
  const items = trayItems(active, [event], [], now, 'darwin', undefined, mics)
  const at = items.findIndex(i => i.id === 'microphone')
  expect(items.slice(at - 2, at + 3).map(i => i.id)).toEqual(['ask', 'recent', 'microphone', 'sep', 'open'])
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
it('groups later meetings by local day across midnight and gives each its own actions', () => {
  const at = new Date(2026, 11, 8, 23, 30).getTime()
  const meeting = (id: string, day: number, hour: number, minute = 45) => {
    const start = new Date(2026, 11, day, hour, minute).getTime()
    return { ...event, id, title: id, start, end: start + 60_000 }
  }
  const events = [meeting('First', 8, 23, 40), meeting('Second', 8, 23), meeting('Third', 9, 9), meeting('Fourth', 9, 10), meeting('Fifth', 10, 9)]
  const menu = trayItems(null, [...events].reverse(), [], at)
  expect(menu.filter(i => ['upcoming', 'day', 'next'].includes(i.id)).map(i => i.label)).toEqual([
    'Upcoming in 10 m', '11:40 PM · First', 'Today', '11:45 PM · Second', 'Tomorrow', '9:45 AM · Third', '10:45 AM · Fourth', 'Thu, Dec 10', '9:45 AM · Fifth',
  ])
  expect(menu.filter(i => i.id === 'next').slice(1).map(i => i.submenu?.map(a => [a.label, a.eventId]))).toEqual([
    [['Join and record', 'Second'], ['Record', 'Second']], [['Join and record', 'Third'], ['Record', 'Third']],
    [['Join and record', 'Fourth'], ['Record', 'Fourth']], [['Join and record', 'Fifth'], ['Record', 'Fifth']],
  ])
  const midnight = new Date(2026, 11, 9).getTime()
  expect(trayItems(null, events, [], midnight).filter(i => i.id === 'day').map(i => i.label)).toEqual(['Today', 'Tomorrow'])
})
it('caps the menu at eight meetings and later meetings at three days out, after filtering', () => {
  const meetings = Array.from({ length: 12 }, (_, i) => ({ ...event, id: String(i), start: now + (i + 1) * 60_000 }))
  const hidden = [{ ...event, id: 'declined', declined: true }, { ...event, id: 'personal', url: null }]
  const menu = trayItems(null, [...hidden, ...[...meetings].reverse()])
  expect(menu.filter(i => i.id === 'next')).toHaveLength(8)
  expect(menu.filter(i => i.id === 'next').slice(1).map(i => i.submenu?.[0]?.eventId)).toEqual(['1', '2', '3', '4', '5', '6', '7'])
  const edge = { ...event, id: 'edge', start: now + 3 * 86_400_000, end: now + 3 * 86_400_000 + 60_000 }
  const outside = { ...edge, id: 'outside', start: edge.start + 1 }
  const bounded = trayItems(null, [outside, edge, event])
  expect(bounded.filter(i => i.id === 'next')).toHaveLength(2)
  expect(bounded.find(i => i.submenu?.[0]?.eventId === 'edge')).toBeDefined()
  expect(bounded.some(i => i.submenu?.[0]?.eventId === 'outside')).toBe(false)
})
it('goes straight to New recording when every meeting is ineligible', () => {
  const menu = trayItems(null, [{ ...event, declined: true }, { ...event, end: now }, { ...event, url: null }])
  expect(menu.map(i => i.id)).toEqual(trayItems(null).map(i => i.id))
})
it('uses the supplied regional clock for meeting rows and the interface language for day labels', () => {
  setLanguage('fr')
  const tomorrow = new Date(2026, 10, 10, 14, 30).getTime()
  const events = [event, { ...event, id: 'later', start: tomorrow, end: tomorrow + 60_000 }]
  const menu = trayItems(null, events, [], now, 'darwin', (ms, dated) => formatTrayTime(ms, dated, 'en-GB'))
  expect(menu[1].label).toBe('14:00 · Launch planning')
  expect(menu.find(i => i.id === 'day')?.label).toBe('Demain')
})
it('localizes the upcoming label and duration in every interface language', () => {
  for (const { id } of LOCALES) {
    setLanguage(id)
    const menu = trayItems(null, [event])
    expect(menu[0].label).not.toMatch(/\{time\}/)
    if (id !== 'en') expect(menu[0].label).not.toContain('Upcoming in')
  }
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
    expect(trayLook('darwin', null, 0, event, now)).toMatchObject({ icon: 'tray-titled', title: 'Launch planning · in 1 h' })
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
    [1440 + 1 / 60, 'Nov 10 1:00 PM'], [1440, 'in 24 h'], [1439, 'in 23 h 59 m'],
    [530, 'in 8 h 50 m'], [360, 'in 6 h'], [121, 'in 2 h 1 m'], [83, 'in 1 h 23 m'], [60 + 1 / 60, 'in 1 h 1 m'], [60, 'in 1 h'], [30, 'in 30 m'],
    [5, 'in 5 m'], [1, 'in 1 m'], [1 / 60, 'in 1 m'], [0, 'Now'], [-29, 'Now'], [-30, ''],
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

  // Settings → General "Hide Yogurt from screen shares during calls": the icon steps aside during calls only, so it shows no meeting name
  it.each([
    [360, 'in 6 h'], [30, 'in 30 m'], [0, 'Now'], [24 * 60, 'in 24 h'],
    [24 * 60 + 1 / 60, 'Nov 10 1:00 PM'], [-30, ''],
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
      expect(look.title ?? look.tooltip).toBe('Quarterly review · in 15 h 45 m')
    }
    const menu = trayItems(null, next ? [next] : [], [], at)
    expect(menu[0]).toMatchObject({ id: 'upcoming', label: 'Upcoming in 15 h 45 m', enabled: false })
    expect(menu[1]).toMatchObject({ id: 'next', label: '9:00 AM · Quarterly review', enabled: false })
    expect(menu.slice(0, 6).map(i => i.id)).toEqual(['upcoming', 'next', 'join', 'record', 'sep', 'new'])
    expect(trayTitle(null, { ...monday, title: 'W'.repeat(40) }, at)).toBe('W'.repeat(21) + '… · Nov 23 2:00 PM')
  })

  it('keeps a meeting that started yesterday until its actual end', () => {
    const at = new Date(2026, 10, 20, 0, 5).getTime()
    const overnight = { ...event, start: at - 15 * min, end: at + 5 * min }
    expect(trayTitle(null, nextTrayEvent([overnight], at), at)).toBe('Now · Launch planning')
    expect(trayItems(null, [overnight], [], at)[2]).toMatchObject({ id: 'join', enabled: true })
  })

  it('uses regional date order and a 24-hour clock', () => {
    const at = new Date(2026, 10, 19, 10).getTime(), start = new Date(2026, 10, 20, 14, 30).getTime()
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
    expect(title(cluster.repeat(22))).toBe(cluster.repeat(22) + ' · in 1 h')
    expect(title(cluster.repeat(23))).toBe(cluster.repeat(21) + '… · in 1 h')
    expect(title('    ')).toBe('Meeting · in 1 h')
    expect(title('Weekly\n sync')).toBe('Weekly sync · in 1 h')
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
