import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { calendarEventUrl, formatTrayTime, hasTrayHost, nextTrayEvent, trayItems, trayLook, trayTitle } from '../src/main/trayMenu'
import { LOCALES, setLanguage, t } from '../src/shared/i18n'
const now = new Date(2026, 10, 9, 13).getTime()
const event = { id: 'event', title: 'Launch planning', start: now + 3600000, end: now + 7200000, attendees: [], url: 'https://example.com/call' }
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(now); setLanguage('en') })
afterEach(() => vi.useRealTimers())
it('shows join-and-record then join-only shortcuts from ten minutes before start until the meeting ends', () => {
  for (const offset of [-600_001, -600_000, -480_000, 0, 1_200_000, 3_599_999, 3_600_000]) {
    const at = event.start + offset
    const menu = trayItems(null, [event], at)
    expect(menu.filter(i => i.id === 'join' || i.id === 'join-only')).toEqual(offset >= -600_000 && offset < 3_600_000 ? [
      { id: 'join', label: 'Join and record Launch planning', enabled: true, eventId: event.id },
      { id: 'join-only', label: 'Join Launch planning', enabled: true, eventId: event.id },
    ] : [])
    expect(menu.some(i => i.id === 'record')).toBe(false)
    if (offset >= -600_000 && offset < 3_600_000) expect(menu.slice(0, 4).map(i => i.id)).toEqual(['join', 'join-only', 'sep', 'day'])
  }
})
it('keeps overlapping rows chronological while both shortcuts follow the title’s selected meeting', () => {
  const early = { ...event, id: 'early', start: now - 30 * 60_000 }
  const late = { ...event, id: 'late', start: now - 10 * 60_000 }
  const menu = trayItems(null, [late, early], now)
  expect(menu.filter(i => i.id === 'next').map(i => i.eventId)).toEqual(['early', 'late'])
  expect(menu.filter(i => i.id === 'join' || i.id === 'join-only').map(i => i.eventId)).toEqual(Array(2).fill(nextTrayEvent([early, late], now)!.id))
  expect(menu.filter(i => i.id === 'day').map(i => i.label)).toEqual(['Today'])
})
it('keeps linkless meetings and solo blocks in their submenus without a top shortcut', () => {
  for (const meeting of [
    { ...event, start: now, url: null, attendees: [{ name: 'Guest', email: null }] },
    { ...event, start: now, url: '  ', attendees: [] },
    { ...event, start: now, allDay: true },
    { ...event, start: now, declined: true },
  ]) expect(trayItems(null, [meeting], now).some(i => ['join', 'join-only', 'record'].includes(i.id))).toBe(false)
})
it('localizes both shortcuts in every language and shortens their titles like an event row', () => {
  const title = '👩🏽‍💻'.repeat(41), meeting = { ...event, title, start: now }
  for (const { id } of LOCALES) {
    setLanguage(id)
    const shortcuts = trayItems(null, [meeting], now).slice(0, 2)
    expect(shortcuts.map(i => i.label)).toEqual(['Join and record {title}', 'Join {title}'].map(key => t(key, { title: '👩🏽‍💻'.repeat(39) + '…' })))
    for (const shortcut of shortcuts) {
      expect(shortcut.label).not.toContain('{title}')
      if (id !== 'en') expect(shortcut.label).not.toMatch(/^Join /)
    }
  }
  setLanguage('en')
  expect(trayItems(null, [{ ...meeting, title: '  Weekly\n sync  ' }], now).slice(0, 2).map(i => i.label)).toEqual(['Join and record Weekly sync', 'Join Weekly sync'])
  expect(trayItems(null, [{ ...meeting, title: '  ' }], now).slice(0, 2).map(i => i.label)).toEqual(['Join and record Meeting', 'Join Meeting'])
})
it('keeps only recording, Ask and app navigation while idle', () => {
  const items = trayItems(null)
  expect(items.map(i => i.id)).toEqual(['new', 'ask', 'sep', 'open', 'settings', 'sep', 'quit'])
  expect(items[0]).toMatchObject({ label: 'New recording', enabled: true })
  expect(items.filter(i => ['Recent', 'Microphone', 'Calendars'].includes(i.label))).toEqual([])
  expect(items.find(i => i.id === 'settings')?.accelerator).toBe('Command+,')
})
it('includes solo blocks and puts each timed event’s call actions in its own submenu', () => {
  const personal = { ...event, attendees: [], url: null }
  expect(nextTrayEvent([personal], now)).toBeUndefined()
  expect(nextTrayEvent([{ ...event, end: now }], now)).toBeUndefined()
  expect(nextTrayEvent([event, { ...event, id: 'live', start: now - 1000 }], now)?.id).toBe('live')
  const menu = trayItems(null, [event])
  expect(menu.slice(0, 4).map(i => i.id)).toEqual(['day', 'next', 'sep', 'new'])
  expect(menu[0]).toMatchObject({ label: 'Today', enabled: false })
  expect(menu[1]).toMatchObject({ label: '2:00 PM · Launch planning', enabled: true })
  expect(menu[1].submenu?.filter(i => i.id === 'join' || i.id === 'record')).toEqual([
    { id: 'join', label: 'Join and record', enabled: true, eventId: event.id },
    { id: 'record', label: 'Record', enabled: true, eventId: event.id },
  ])
})
it('offers Record for a solo block before and during it, then removes the ended row', () => {
  for (const start of [event.start, now - 1000]) {
    const row = trayItems(null, [{ ...event, start, url: null }])[1]
    expect(row.submenu?.filter(i => i.id === 'record')).toEqual([{ id: 'record', label: 'Record', enabled: true, eventId: event.id }])
  }
  const ended = trayItems(null, [{ ...event, start: now - 3600000, end: now, url: null }])[1]
  expect(ended).toMatchObject({ id: 'day', label: 'No events', enabled: false })
})
it('shows the same remaining time in the title and every ongoing menu row, rounding up the last minute', () => {
  for (const [remaining, time] of [[65 * 60_000, '1h 5m'], [8 * 60_000, '8m'], [60_000, '1m'], [1, '1m']] as const) {
    const live = { ...event, start: now - 60_000, end: now + remaining }
    expect(trayTitle(null, live, now)).toBe(`Launch planning · ${time} left`)
    expect(trayTitle(null, live, now, formatTrayTime, false)).toBe(`${time} left`)
    expect(trayItems(null, [live], now).find(i => i.id === 'next')?.label).toBe(`12:59 PM · Launch planning · ${time} left`)
  }
  expect(trayTitle(null, { ...event, start: now - 60_000, end: now }, now)).toBe('')
})
it('prefers a linked ongoing meeting, then the later start, with a stable tie and future meetings still chronological', () => {
  const earlier = { ...event, id: 'earlier', title: 'Earlier', start: now - 30 * 60_000, end: now + 8 * 60_000 }
  const later = { ...earlier, id: 'later', title: 'Later', start: now - 10 * 60_000, end: now + 15 * 60_000 }
  const noLink = { ...later, url: null, attendees: [{ name: 'Guest', email: null }] }
  expect(nextTrayEvent([noLink, earlier, event], now)).toBe(earlier)
  expect(nextTrayEvent([earlier, later, event], now)).toBe(later)
  expect(nextTrayEvent([noLink, { ...earlier, url: null, attendees: noLink.attendees }], now)).toBe(noLink)
  const tied = { ...later, id: 'z' }
  expect(nextTrayEvent([tied, later], now)).toBe(later)
  expect(nextTrayEvent([later, tied], now)).toBe(later)
  const future = { ...event, id: 'sooner', start: now + 60_000, end: now + 30 * 60_000, url: null, attendees: noLink.attendees }
  expect(nextTrayEvent([event, future], now)).toBe(future)
  expect(trayItems(null, [earlier, later, future], now).filter(i => i.id === 'next').map(i => i.label)).toEqual([
    '12:30 PM · Earlier · 8m left', '12:50 PM · Later · 15m left', '1:01 PM · Launch planning',
  ])
})
it('localizes remaining time with and without a title in all interface languages', () => {
  const live = { ...event, start: now, end: now + 65 * 60_000 }
  for (const { id } of LOCALES) {
    setLanguage(id)
    const title = trayTitle(null, live, now)
    const hidden = trayTitle(null, live, now, formatTrayTime, false)
    expect(title).toContain(hidden)
    expect(title).not.toMatch(/\{(?:title|time)\}/)
    if (id !== 'en') expect(title).not.toContain(' left')
    expect(trayItems(null, [live], now).find(i => i.id === 'next')?.label).toBe(`${formatTrayTime(now, false)} · ${title}`)
  }
})
it('keeps solo blocks chronological while the title selects the next real meeting', () => {
  const at = (h: number, m: number, s = 0) => new Date(2026, 11, 11, h, m, s).getTime()
  const block = { ...event, id: 'block', title: 'Focus time', start: at(12, 45), end: at(14, 15), url: null }
  const call = { ...event, id: 'call', title: 'Design review', start: at(13, 15), end: at(13, 45) }
  for (const [time, next, title] of [
    [at(12, 15), call, 'Design review · in 1 h'],
    [at(12, 45), call, 'Design review · in 30 m'],
    [at(13, 14, 59), call, 'Design review · in 1 m'],
    [at(13, 15), call, 'Design review · 30m left'],
    [at(13, 45), undefined, ''],
  ] as const) {
    expect(nextTrayEvent([call, block], time)).toBe(next)
    expect(trayTitle(null, nextTrayEvent([call, block], time), time)).toBe(title)
    for (const active of [null, { eventId: call.id, title: call.title, elapsedMs: 1000, paused: false }, { eventId: call.id, title: call.title, elapsedMs: 1000, paused: true }]) {
      expect(trayItems(active, [call, block], time).filter(i => i.id === 'next').map(i => i.eventId)).toEqual(time === at(13, 45) ? ['block'] : active ? ['call', 'block'] : ['block', 'call'])
    }
  }
})
it('does not use a meeting link to break a future start-time tie', () => {
  const block = { ...event, id: 'a-block', url: null, attendees: [{ name: 'Guest', email: null }] }
  const call = { ...event, id: 'z-call' }
  expect(nextTrayEvent([call, block], now)).toBe(block)
  expect(nextTrayEvent([block, call], event.start)).toBe(call)
})
it('keeps recording controls first and details available while recording or paused', () => {
  const next = { ...event, start: now + 25 * 60_000 }
  const later = { ...event, id: 'later', title: 'Review' }
  for (const paused of [false, true]) {
    const items = trayItems({ elapsedMs: 723000, title: 'Standup', paused }, [later, next])
    expect(items.map(i => i.id)).toEqual(['status', 'pause', 'stop', 'sep', 'day', 'next', 'join-only', 'day', 'next', 'sep', 'ask', 'sep', 'open', 'settings', 'sep', 'quit'])
    expect(items[0]).toMatchObject({ enabled: false, label: `${paused ? 'Paused' : 'Recording'} · Standup · 12:03` })
    expect(items[1].label).toBe(paused ? 'Resume recording' : 'Pause recording')
    expect(items[2].label).toBe('Stop recording')
    expect(items[4]).toEqual({ id: 'day', label: 'Upcoming in 25 m', enabled: false })
    for (const row of items.filter(i => i.id === 'next')) {
      expect(row.enabled).toBe(true)
      expect(row.submenu?.find(i => i.id === 'record')?.enabled).toBe(false)
      expect(row.submenu?.find(i => i.id === 'join-only')?.enabled).toBe(true)
    }
    expect(trayItems({ elapsedMs: 723000, title: 'Standup', paused }).map(i => i.id)).toEqual(['status', 'pause', 'stop', 'sep', 'ask', 'sep', 'open', 'settings', 'sep', 'quit'])
  }
})
it('prefers linked ongoing events, using recording aliases to break ties', () => {
  const own = { ...event, id: 'copy', aliases: ['own'], start: now - 60_000, url: null }
  const linked = { ...event, id: 'call', start: now - 60_000 }
  expect(nextTrayEvent([linked, own], now, { eventId: 'own' })).toBe(linked)
  const recordedCall = { ...own, url: event.url }
  expect(nextTrayEvent([linked, recordedCall], now, { eventId: 'own' })).toBe(recordedCall)
  expect(nextTrayEvent([linked, { ...own, start: now + 60_000 }], now, { eventId: 'own' })).toBe(linked)
  expect(nextTrayEvent([linked, own], now, { eventId: null })).toBe(linked)
  expect(nextTrayEvent([{ ...own, declined: true }, { ...linked, allDay: true }], now)).toBeUndefined()
})
it.each([null, { title: 'Notes', elapsedMs: 723000, paused: false }, { title: 'Notes', elapsedMs: 723000, paused: true }])('keeps device, calendar and recent-note choices out of the menu for %j', active => {
  const items = trayItems(active, [event])
  expect(items.filter(i => ['Recent', 'Microphone', 'Calendars'].includes(i.label))).toEqual([])
  expect(items.slice(-6).map(i => i.id)).toEqual(['ask', 'sep', 'open', 'settings', 'sep', 'quit'])
})
it('keeps remaining events chronological, including overnight blocks, and rolls over at local midnight', () => {
  const at = new Date(2026, 11, 8, 23, 30).getTime()
  const meeting = (id: string, day: number, hour: number) => {
    const start = new Date(2026, 11, day, hour).getTime()
    return { ...event, id, title: id, start, end: start + 3600000 }
  }
  const events = [meeting('Earlier', 8, 9), meeting('Overnight', 8, 23), meeting('Tomorrow', 9, 9)]
  events[1].end += 3600000
  const menu = trayItems(null, [...events].reverse(), at)
  expect(menu.filter(i => i.id === 'next').map(i => i.label)).toEqual(['11:00 PM · Overnight · 1h 30m left'])
  expect(menu.find(i => i.id === 'next')?.enabled).toBe(true)
  expect(menu.find(i => i.id === 'next')?.submenu?.find(i => i.id === 'record')).toMatchObject({ eventId: 'Overnight', enabled: true })
  const midnight = new Date(2026, 11, 9).getTime()
  expect(trayItems(null, events, midnight).filter(i => i.id === 'next').map(i => i.label)).toEqual(['11:00 PM · Overnight · 1h left', '9:00 AM · Tomorrow'])
})
it('keeps every timed event today, including blocks, with no eight-row cap', () => {
  const meetings = Array.from({ length: 12 }, (_, i) => ({ ...event, id: String(i), start: now + (i + 1) * 60_000 }))
  const menu = trayItems(null, [{ ...event, declined: true }, { ...event, id: 'block', url: null }, ...meetings.reverse()])
  expect(menu.filter(i => i.id === 'next')).toHaveLength(13)
  expect(menu.filter(i => i.id === 'next').map(i => i.eventId)).toEqual([...Array.from({ length: 12 }, (_, i) => String(i)), 'block'])
})
it('says No events for an empty day and omits the agenda when disabled', () => {
  expect(trayItems(null, [{ ...event, declined: true }]).slice(0, 2).map(i => i.label)).toEqual(['Today', 'No events'])
  expect(trayItems(null).some(i => i.id === 'day')).toBe(false)
})
it('uses the supplied regional clock for meeting rows and the interface language for day labels', () => {
  setLanguage('fr')
  const tomorrow = new Date(2026, 10, 10, 14, 30).getTime()
  const events = [event, { ...event, id: 'later', start: tomorrow, end: tomorrow + 60_000 }]
  const menu = trayItems(null, events, now, 'darwin', (ms, dated) => formatTrayTime(ms, dated, 'en-GB'))
  expect(menu[1].label).toBe('14:00 · Launch planning')
  expect(menu.find(i => i.id === 'day')?.label).toBe(t('Today'))
})
it('hides all-day events in every interface language', () => {
  for (const { id } of LOCALES) {
    setLanguage(id)
    const menu = trayItems(null, [{ ...event, title: 'Holiday', allDay: true }])
    expect(menu.slice(0, 2).map(i => i.label)).toEqual([t('Today'), t('No events')])
    expect(menu.some(i => i.id === 'next')).toBe(false)
  }
})
it('keeps elapsed time out of the recording title and names the paused state', () => {
  expect(trayTitle(null)).toBe('')
  expect(trayTitle({ paused: false })).toBe('')
  expect(trayTitle({ paused: true })).toBe('Paused')
  expect(trayLook('darwin', { paused: false }, 3661000).tooltip).toBe('Yogurt is recording · 1:01:01')
})

describe('Windows and Linux tray', () => {
  it('Settings shows Ctrl there and ⌘ on a Mac', () => {
    const settings = (os?: string) => trayItems(null, undefined, Date.now(), os).find(i => i.id === 'settings')?.accelerator
    expect([settings(), settings('darwin'), settings('win32'), settings('linux')]).toEqual(['Command+,', 'Command+,', 'Ctrl+,', 'Ctrl+,'])
  })
  it('a Mac keeps its template icon and moves recording elapsed time into the tooltip', () => {
    expect(trayLook('darwin', null, 0)).toEqual({ icon: 'tray', template: true, title: '', tooltip: 'Yogurt' })
    expect(trayLook('darwin', { paused: false }, 723000)).toEqual({ icon: 'tray', template: true, title: '', tooltip: 'Yogurt is recording · 12:03' })
    expect(trayLook('darwin', { paused: true }, 723000)).toEqual({ icon: 'tray-titled', template: true, title: 'Paused', tooltip: 'Recording paused · 12:03' })
  })
  // Each tooltip change makes Electron's Linux tray send its whole menu again, and GNOME redraws an open menu: a clock in
  // the tooltip made the open menu blink every second while recording (#265). So the Linux tooltip doesn't tick.
  it('on Linux the tooltip of a running recording stays the same from second to second', () => {
    const at = (ms: number) => trayLook('linux', { paused: false }, ms).tooltip
    expect(new Set([at(723000), at(724000), at(3_600_000)]).size).toBe(1)
  })

  it('shows the selected live calendar event during recording, keeping Paused ahead of it', () => {
    const live = { ...event, start: now - 60_000, end: now + 8 * 60_000 }
    const active = { paused: false, eventId: live.id }
    expect(trayLook('darwin', active, 723000, live, now)).toMatchObject({ title: 'Launch planning · 8m left', tooltip: 'Yogurt is recording · 12:03' })
    expect(trayLook('darwin', active, 723000, live, now, formatTrayTime, false).title).toBe('8m left')
    for (const next of [undefined, event, { ...live, end: now }]) {
      expect(trayLook('darwin', active, 723000, next, now).title).toBe('')
    }
    expect(trayLook('darwin', { paused: false, eventId: null }, 723000, live, now).title).toBe('Launch planning · 8m left')
    expect(trayLook('darwin', { ...active, paused: true }, 723000, live, now).title).toBe('Paused')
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
    [5, 'in 5 m'], [1, 'in 1 m'], [1 / 60, 'in 1 m'], [0, '30m left'], [-29, '1m left'], [-30, ''],
  ] as const)('%s minutes until the meeting', (offset, when) => {
    const start = now + offset * min
    const next = nextTrayEvent([{ ...event, start, end: start + 30 * min }], now)
    const line = when ? `Launch planning · ${when}` : ''
    expect(trayLook('darwin', null, 0, next, now)).toMatchObject({ title: line, icon: line ? 'tray-titled' : 'tray' })
    for (const os of ['linux', 'win32']) {
      const look = trayLook(os, null, 0, next, now)
      expect(look.title).toBeNull()
      expect(look.tooltip).toBe(line || trayLook(os, null, 0).tooltip)
    }
  })

  // Settings → General "Hide Yogurt from screen shares during calls": the icon steps aside during calls only, so it shows no meeting name
  it.each([
    [360, 'in 6 h'], [30, 'in 30 m'], [0, '30m left'], [24 * 60, 'in 24 h'],
    [24 * 60 + 1 / 60, 'Nov 10 1:00 PM'], [-30, ''],
  ] as const)('names no meeting %s minutes before it while Yogurt hides from screen sharing', (offset, when) => {
    const start = now + offset * min
    const next = nextTrayEvent([{ ...event, start, end: start + 30 * min }], now)
    expect(trayTitle(null, next, now, formatTrayTime, false)).toBe(when)
    expect(trayLook('darwin', null, 0, next, now, formatTrayTime, false)).toMatchObject({ title: when, icon: when ? 'tray-titled' : 'tray' })
    for (const os of ['linux', 'win32']) expect(trayLook(os, null, 0, next, now, formatTrayTime, false).tooltip).toBe(when || 'Yogurt')
    // Elapsed time stays in the tooltip when names are hidden.
    expect(trayLook('darwin', { paused: false }, 723000, undefined, now, formatTrayTime, false).title).toBe('')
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
    const menu = trayItems(null, next ? [next] : [], at)
    expect(menu[0]).toMatchObject({ id: 'day', label: 'Fri, Nov 20', enabled: false })
    expect(menu[1]).toMatchObject({ id: 'next', label: '9:00 AM · Quarterly review', enabled: true })
    expect(menu.slice(0, 4).map(i => i.id)).toEqual(['day', 'next', 'sep', 'new'])
    expect(trayTitle(null, { ...monday, title: 'W'.repeat(40) }, at)).toBe('W'.repeat(21) + '… · Nov 23 2:00 PM')
  })

  it('keeps a meeting that started yesterday until its actual end', () => {
    const at = new Date(2026, 10, 20, 0, 5).getTime()
    const overnight = { ...event, start: at - 15 * min, end: at + 5 * min }
    expect(trayTitle(null, nextTrayEvent([overnight], at), at)).toBe('Launch planning · 5m left')
    expect(trayItems(null, [overnight], at).find(i => i.id === 'next')?.submenu?.find(i => i.id === 'join')).toMatchObject({ id: 'join', enabled: true })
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

  it('keeps the localized pause label and elapsed hover details during a live meeting', () => {
    setLanguage('fr')
    const live = { ...event, start: now }
    for (const paused of [false, true]) {
      expect(trayLook('darwin', { paused, eventId: live.id }, 754000, live, now).title).toBe(paused ? 'En pause' : trayTitle(null, live, now))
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

it('picks a noon 1:1 over solo blocks and leaves the idle title empty after it ends', () => {
  const at = (h: number, m = 0) => new Date(2026, 11, 11, h, m).getTime()
  const travel = { ...event, id: 'travel', title: 'Travel day', start: at(3, 45), end: at(17, 15), url: null }
  const lunch = { ...travel, id: 'lunch', title: 'Lunch block', start: at(12), end: at(13) }
  const weekly = { ...lunch, id: 'weekly', title: 'Weekly sync', attendees: [{ name: 'Guest', email: 'guest@example.test' }] }
  const events = [travel, lunch, weekly]
  expect(nextTrayEvent(events, at(12, 52))).toBe(weekly)
  expect(trayTitle(null, nextTrayEvent(events, at(12, 52)), at(12, 52))).toBe('Weekly sync · 8m left')
  expect(trayTitle(null, nextTrayEvent(events, at(13, 30)), at(13, 30))).toBe('')
  expect(trayItems(null, events, at(12, 52)).filter(i => i.id === 'next').map(i => i.label)).toEqual([
    '3:45 AM · Travel day · 4h 23m left', '12:00 PM · Lunch block · 8m left', '12:00 PM · Weekly sync · 8m left',
  ])
  const call = { ...lunch, id: 'call', url: 'https://example.com/call' }
  expect(nextTrayEvent([...events, call], at(12, 52))).toBe(call)
  expect(nextTrayEvent([...events, call], at(12, 52), { eventId: travel.id })).toBe(call)
  const self = { ...lunch, ownEmail: 'self@example.test', attendees: [{ name: 'Self', email: 'SELF@example.test' }] }
  expect(nextTrayEvent([self, weekly], at(12, 52))).toBe(weekly)
  expect(nextTrayEvent([lunch, { ...travel, solo: true, attendees: weekly.attendees }], at(12, 52))).toBeUndefined()
  const shorter = { ...lunch, id: 'shorter', end: at(12, 55) }
  expect(nextTrayEvent([lunch, shorter], at(12, 52))).toBeUndefined()
  const later = { ...lunch, id: 'later', start: at(12, 30), end: at(15) }
  expect(nextTrayEvent([shorter, later], at(12, 52))).toBeUndefined()
  expect(nextTrayEvent([lunch, weekly, call], at(11))).toBe(weekly)
  expect(nextTrayEvent([lunch, weekly], at(11))).toBe(weekly)
})

it('excludes all-day and multiday events from the menu and title', () => {
  const start = new Date(2026, 11, 11).getTime(), end = new Date(2026, 11, 12).getTime(), at = start + 12 * 3600000
  const holiday = { ...event, id: 'holiday', title: 'Holiday', start, end, allDay: true }
  const trip = { ...holiday, id: 'trip', title: 'Trip', start: new Date(2026, 11, 10).getTime() }
  const tomorrow = { ...holiday, id: 'tomorrow', title: 'Tomorrow', start: end, end: new Date(2026, 11, 13).getTime() }
  const events = [holiday, trip, tomorrow, { ...holiday, id: 'declined', title: 'Declined', declined: true }]
  const menu = trayItems({ title: 'Notes', elapsedMs: 1000 }, events, at)
  expect(menu[0]).toMatchObject({ id: 'status' })
  expect(menu.filter(i => i.id === 'next').map(i => i.label)).toEqual([])
  expect(menu.some(i => /Tomorrow|Declined/.test(i.label))).toBe(false)
  expect(nextTrayEvent(events, at)).toBeUndefined()
  expect(trayTitle(null, holiday, at)).toBe('')
  expect(trayItems(null, events, end)[1].label).toBe('No events')
})

it('shows time, guest replies, location and trimmed notes before independent event actions', () => {
  const notes = '👩🏽‍💻'.repeat(80)
  const meeting = { ...event, calendarItemId: 'item/with?reserved#characters', location: 'Conference room', notes,
    attendees: [{ name: 'Guest A', email: null, reply: 'accepted' as const }, { name: 'Guest B', email: null, reply: 'pending' as const }] }
  const details = trayItems(null, [meeting], now)[1].submenu!
  expect(details.slice(0, 5).map(i => i.label)).toEqual(['Launch planning', 'Nov 9 2:00 PM – 3:00 PM', 'Guest A · Accepted', 'Guest B · No reply', 'Conference room'])
  expect(details[5]).toMatchObject({ label: '👩🏽‍💻'.repeat(59) + '…', toolTip: notes, enabled: false })
  expect(details.slice(7).map(i => [i.id, i.enabled])).toEqual([
    ['join', true], ['join-only', true], ['record', true], ['copy-link', true], ['open-calendar', true],
  ])
  expect(calendarEventUrl(meeting, 'darwin')).toBe(`ical://ekevent/${event.start / 1000 - 978307200}/item%2Fwith%3Freserved%23characters?method=show&options=more`)
  expect(calendarEventUrl(meeting, 'linux')).toBeUndefined()
  expect(calendarEventUrl(event, 'darwin')).toBeUndefined()
  const name = 'Guest '.repeat(20)
  const guest = trayItems(null, [{ ...meeting, attendees: [{ name, email: null, reply: 'declined' }] }], now)[1].submenu![2]
  expect(guest.label).toMatch(/… · Declined$/)
  expect(guest.toolTip).toBe(`${name} · Declined`)
})

it('omits tooltips on event rows and on details that fit after whitespace normalization', () => {
  for (const title of ['Review', 'Review '.repeat(20)]) {
    const row = trayItems(null, [{ ...event, title, location: ' Room\n one ', notes: 'Read the draft.' }], now)[1]
    expect(row.toolTip).toBeUndefined()
    expect(row.submenu?.find(i => i.label === 'Room one')?.toolTip).toBeUndefined()
    expect(row.submenu?.find(i => i.label === 'Read the draft.')?.toolTip).toBeUndefined()
    expect(row.submenu?.[1].toolTip).toBeUndefined()
    expect(row.submenu?.[0].toolTip).toBe(title.length > 60 ? title : undefined)
  }
  for (const length of [60, 61]) {
    const notes = '👩🏽‍💻'.repeat(length)
    const details = trayItems(null, [{ ...event, notes }], now)[1].submenu!
    expect(details[2].toolTip).toBe(length > 60 ? notes : undefined)
  }
})

it.each([
  ['', ''],
  ['Review the draft.\n\n', 'Review the draft.'],
  ['', 'Bring the updated numbers.'],
  ['Review the draft.\n\n', 'Review the draft. Bring the updated numbers.'],
])('removes the generated conference section while preserving surrounding notes (%s, %s)', (before, expected) => {
  const marker = '-::~:~::~:~:~:~:~:~:~:~::~:~::-'
  const after = expected.includes('Bring') ? '\n\nBring the updated numbers.' : ''
  const notes = `${before}${marker}\nJoin with Google Meet: https://meet.google.com/abc-defg-hij\nOr dial: +1 555-0100 PIN: 123456#\nPlease do not edit this section.\n${marker}${after}`
  const meeting = { ...event, notes }
  const details = trayItems(null, [meeting], now)[1].submenu!.filter(i => i.id === 'detail')
  expect(details.map(i => i.label)).toEqual(['Launch planning', 'Nov 9 2:00 PM – 3:00 PM', ...(expected ? [expected] : [])])
  expect(meeting.notes).toBe(notes)
})

it('removes an unfinished generated section but keeps ordinary notes and links', () => {
  const notes = 'Review the draft.\n-::~:~::~:~:~:~::-\nJoin with Google Meet: https://meet.google.com/abc-defg-hij'
  const details = (text: string) => trayItems(null, [{ ...event, notes: text }], now)[1].submenu!.filter(i => i.id === 'detail')
  expect(details(notes).at(-1)?.label).toBe('Review the draft.')
  expect(details('Read https://docs.example.test/draft before joining.').at(-1)?.label).toBe('Read https://docs.example.test/draft before joining.')
  expect(details('Join the research discussion about meeting tools.').at(-1)?.label).toBe('Join the research discussion about meeting tools.')
})

it('omits both past and all-day events even if they have a meeting link', () => {
  for (const meeting of [{ ...event, start: now - 3600000, end: now }, { ...event, allDay: true }]) {
    expect(trayItems(null, [meeting], now).some(i => i.id === 'next')).toBe(false)
  }
})

it('uses each event’s calendar color and a neutral fallback for missing or invalid colors', () => {
  const events = ['#3157ab', '#c75428', undefined, 'bad'].map((color, i) => ({ ...event, id: String(i),
    calendar: { id: String(i), name: 'Calendar', source: 'Account', color } }))
  expect(trayItems(null, events, now).filter(i => i.id === 'next').map(i => i.color)).toEqual(['#3157ab', '#c75428', '#8e8e93', '#8e8e93'])
  for (const next of events) {
    expect(trayLook('darwin', null, 0, next, now)).toMatchObject({ icon: 'tray-titled', template: true })
    expect(trayLook('darwin', null, 0, next, now)).not.toHaveProperty('color')
    for (const paused of [false, true]) expect(trayLook('darwin', { paused }, 123000, next, now)).not.toHaveProperty('color')
    for (const os of ['linux', 'win32']) expect(trayLook(os, null, 0, next, now)).not.toHaveProperty('color')
  }
  expect(trayLook('darwin', null, 0)).not.toHaveProperty('color')
})

it('at the end of the day shows the next occupied date, including its solo blocks, in chronological order', () => {
  const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).getTime()
  const time = at(11, 22, 30)
  vi.setSystemTime(time)
  const ended = { ...event, id: 'ended', start: at(11, 8, 30), end: at(11, 9) }
  const block = { ...event, id: 'block', title: 'Focus time', start: at(14, 8), end: at(14, 9), url: null }
  const call = { ...event, id: 'call', start: at(14, 9), end: at(14, 10) }
  const later = { ...event, id: 'later', start: at(15, 8), end: at(15, 9) }
  const declined = { ...event, id: 'declined', start: at(12, 8), end: at(12, 9), declined: true }
  const events = [later, call, ended, declined, block]
  for (const { id } of LOCALES) {
    setLanguage(id)
    const menu = trayItems(null, events, time)
    expect(menu.filter(i => i.id === 'day').map(i => i.label)).toEqual([block].map(e => new Date(e.start).toLocaleDateString(id, { weekday: 'short', month: 'short', day: 'numeric' })))
    expect(menu.filter(i => i.id === 'next').map(i => i.eventId)).toEqual(['block', 'call'])
    expect(nextTrayEvent(events, time)).toBe(call)
  }
})

it('keeps live events ahead of later dates and removes them when they end', () => {
  const end = now + 60_000
  const live = { ...event, id: 'live', start: now - 60_000, end }
  const tomorrow = { ...event, id: 'tomorrow', start: now + 86_400_000, end: now + 86_400_000 + 60_000 }
  const events = [tomorrow, live, { ...event, id: 'past', start: now - 3600_000, end: now }]
  expect(trayItems(null, events, now).filter(i => i.id === 'next').map(i => i.label)).toEqual(['12:59 PM · Launch planning · 1m left'])
  expect(trayItems(null, events, end).filter(i => i.id === 'next').map(i => i.eventId)).toEqual(['tomorrow'])
  expect(trayItems(null, [{ ...tomorrow, start: now + 9 * 86_400_000, end: now + 10 * 86_400_000 }], now).slice(0, 2).map(i => i.label)).toEqual(['Today', 'No events'])
})

it('keeps today’s solo blocks in the menu and tomorrow’s real meeting in the idle title', () => {
  const block = { ...event, id: 'block', url: null, start: now - 60_000 }
  const self = { ...block, id: 'self', ownEmail: 'self@example.test', attendees: [{ name: 'Self', email: 'SELF@example.test' }] }
  const tomorrow = { ...event, id: 'tomorrow', start: now + 35 * 3_600_000 + 22 * 60_000, end: now + 36 * 3_600_000, url: 'https://us02.zoom.us/j/demo' }
  const menu = trayItems(null, [self, block, tomorrow, { ...event, allDay: true }], now)
  expect(menu[0]).toMatchObject({ id: 'day', label: 'Today' })
  expect(menu.some(i => ['join', 'join-only', 'record'].includes(i.id))).toBe(false)
  expect(menu.filter(i => i.id === 'next').map(i => i.eventId)).toEqual(['block', 'self'])
  expect(nextTrayEvent([self, block, tomorrow], now)).toBe(tomorrow)
  expect(trayTitle(null, block, now)).toBe('')
  const active = { eventId: block.id, paused: false }
  expect(nextTrayEvent([block, tomorrow], now, active)).toBe(block)
  expect(trayTitle(active, block, now)).toBe('Launch planning · 2h left')
  expect(trayLook('darwin', active, 723000, block, now)).toMatchObject({ icon: 'tray-titled', template: true, tooltip: 'Yogurt is recording · 12:03' })
})

it.each([
  ['https://meet.google.com/demo', 'Google Meet'], ['https://us02.zoom.us/j/demo', 'Zoom'],
  ['https://tenant.zoomgov.com/j/demo', 'Zoom'], ['https://teams.microsoft.com/l/meetup-join/demo', 'Microsoft Teams'],
  ['https://teams.live.com/meet/demo', 'Microsoft Teams'], ['https://example.webex.com/meet/demo', 'Webex'],
  ['https://whereby.com/demo', 'Whereby'], ['https://facetime.apple.com/join/demo', 'FaceTime'],
  ['https://discord.gg/demo', 'Discord'], ['https://around.co/demo', 'Around'], ['https://gotomeeting.com/demo', 'GoTo Meeting'],
  ['https://meet.zoho.com/demo', 'Zoho'], ['https://meetinglab.zoho.eu/demo', 'Zoho'], ['https://meeting.zoho.com.au/demo', 'Zoho'], ['https://meet.zohocloud.ca/demo', 'Zoho'],
  ['https://zoom.us.example.test/demo', ''], ['https://meet.zoho.com.example.test/demo', ''], ['invalid', ''],
])('names the join provider only for its own domain (%s)', (url, provider) => {
  const items = trayItems({ title: 'Notes', elapsedMs: 1000 }, [{ ...event, url }], now)
  expect(items.find(i => i.id === 'join-only')).toMatchObject({ id: 'join-only', label: provider ? `Join ${provider} meeting` : 'Join meeting', eventId: event.id })
})

it('keeps an in-person meeting’s Record action in its submenu', () => {
  const meeting = { ...event, start: now, url: null, attendees: [{ name: 'Guest', email: null }] }
  const menu = trayItems(null, [meeting], now)
  expect(menu.slice(0, 3).map(i => [i.id, i.label])).toEqual([
    ['day', 'Today'], ['next', '1:00 PM · Launch planning · 2h left'], ['sep', ''],
  ])
  expect(menu[1].submenu?.find(i => i.id === 'record')).toMatchObject({ enabled: true, eventId: meeting.id })
})
