import { expect, it, vi } from 'vitest'
import { createPreCallPresence } from '../src/main/preCallPresence'
import { watchIds, type WatchLine } from '../src/main/callNames'
import { callAppName } from '../src/main/detect'
import type { AxWindow } from '../src/main/callNames/parse'
import type { Reading } from '../src/main/detectSignals'

const id = watchIds(null)[0], app = callAppName(id)!
const prompt = { key: 'call', app, event: null, title: '' }
const reading = { micApps: [{ bundleId: id, name: app, pid: 7 }], events: [] }
const windows: AxWindow[] = [{ tree: { r: 'AXWindow', k: [{ r: 'AXOutline', d: 'Participants list', k: [
  { r: 'AXRow', k: [{ r: 'AXStaticText', v: 'Rowan Vale (me)' }] }, { r: 'AXRow', k: [{ r: 'AXStaticText', v: 'Mira Lane' }] },
] }] } }]

it('sees another participant beside the identified user and expires on silence or errors', () => {
  let now = 10_000, line!: (value: WatchLine) => void
  const stop = vi.fn(), watch = vi.fn((_ids, onLine, _pids) => { line = onLine; return { stop } })
  const p = createPreCallPresence(watch, () => now, () => ['Rowan Vale'])
  p.update(prompt, reading)
  expect(watch).toHaveBeenCalledWith(watchIds(app), expect.any(Function), [7])
  expect(p.present()).toBe(false)
  line({ t: now, app: id, windows })
  expect(p.present()).toBe(true)
  now += 5000; expect(p.present()).toBe(false)
  line({ t: now, app: id, windows }); expect(p.present()).toBe(true)
  line({ t: now, error: 'not-trusted' }); expect(p.present()).toBe(false)
  line({ t: now - 5001, app: id, windows }); expect(p.present()).toBe(false)
  line({ t: now, app: id, windows: [{ tree: { r: 'AXOutline', d: 'Participants list', k: [{ r: 'AXRow', k: [{ r: 'AXStaticText', v: 'Rowan Vale (me)' }] }] } }] })
  expect(p.present()).toBe(false)
  p.stop(); expect(stop).toHaveBeenCalledOnce()
  line({ t: now, app: id, windows }); expect(p.present()).toBe(false)
})

it('invalidates a reading on process changes, call loss, hidden windows or read failure', () => {
  const lines: ((value: WatchLine) => void)[] = [], stop = vi.fn()
  const p = createPreCallPresence((_ids, onLine) => { lines.push(onLine); return { stop } }, () => 10_000, () => ['Rowan Vale'])
  p.update(prompt, reading); lines[0]({ t: 10_000, app: id, windows }); expect(p.present()).toBe(true)
  p.update(prompt, { ...reading, micApps: [{ bundleId: id, name: app, pid: 8 }] })
  expect(p.present()).toBe(false)
  lines[0]({ t: 10_000, app: id, windows }); expect(p.present()).toBe(false)
  lines[1]({ t: 10_000, app: id, windows, hidden: true }); expect(p.present()).toBe(false)
  lines[1]({ t: 10_000, app: id, windows }); expect(p.present()).toBe(true)
  p.update(null, reading); expect(p.present()).toBe(false)
  expect(stop).toHaveBeenCalledTimes(2)
})

const tile = (name: string) => ({ r: 'AXTabGroup', d: `${name}, Computer audio unmuted, Video on` })
const tiles = (...names: string[]): AxWindow[] => [{ tree: { r: 'AXWindow', k: names.map(tile) } }]
function reader(names: string[] = ['Rowan Vale'], call = prompt, mic: Reading = reading) {
  let line!: (value: WatchLine) => void
  const notes: string[] = []
  const p = createPreCallPresence((_ids, onLine) => { line = onLine; return { stop() {} } }, () => 10_000, () => names, state => notes.push(state))
  p.update(call, mic)
  return { p, notes, read: (windows: AxWindow[], appId = id) => { line({ t: 10_000, app: appId, windows }); return p.present() } }
}

it('sees someone else from two names in the call window when it does not say which one is the user', () => {
  const r = reader()
  expect(r.read(tiles('Rowan Vale'))).toBe(false)
  expect(r.read(tiles('Rowan Vale', 'Mira Lane'))).toBe(true)
  // the name the user goes by in the call need not be the one in Settings or the computer's
  expect(reader(['Someone Else']).read(tiles('Rowan Vale', 'Mira Lane'))).toBe(true)
  expect(reader([]).read(tiles('Rowan Vale', 'Mira Lane'))).toBe(true)
})

it('never takes the user alone, one unknown person or the same person twice for someone else', () => {
  const r = reader()
  expect(r.read(tiles())).toBe(false)
  expect(r.read(tiles('Mira Lane'))).toBe(false)
  expect(r.read(tiles('Rowan Vale', 'rowan vale '))).toBe(false)
  expect(r.read(tiles('Rowan Vale', 'Mira Lane'))).toBe(true)
  // the other person left again
  expect(r.read(tiles('Rowan Vale'))).toBe(false)
})

it('reads nobody from a call window whose people cannot be read', () => {
  const r = reader()
  expect(r.read([{ title: 'Planning', tree: { r: 'AXWindow', k: [{ r: 'AXButton', d: 'Mute my audio' }, { r: 'AXStaticText', v: 'Participants 2' }] } }])).toBe(false)
  expect(r.notes.at(-1)).toBe('zoom seen=0 me=unknown others=no')
})

it('in a browser call counts only someone else marked talking, since a lobby lists people too', () => {
  const browser = watchIds('Chrome')[0]
  const person = (name: string, talking = false) => {
    let n: AxWindow['tree'] = { r: 'AXStaticText', v: name }
    for (let i = 0; i < 6; i++) n = { r: 'AXGroup', k: [n] }
    return { r: 'AXGroup', c: talking ? ['v5h6Xc'] : [], k: [n] }
  }
  const page = (...people: AxWindow['tree'][]): AxWindow[] => [{ title: 'Meet - Planning', tree: { r: 'AXWindow', k: people } }]
  const r = reader(['Rowan Vale'], { ...prompt, app: 'Chrome' }, { micApps: [{ bundleId: browser, name: 'Chrome' }], events: [] })
  expect(r.read(page(person('You'), person('Mira Lane')), browser)).toBe(false)
  expect(r.read(page(person('You', true), person('Mira Lane')), browser)).toBe(false)
  // without the user's own tile known, the person talking may be the user
  expect(r.read(page(person('Rowan Vale'), person('Mira Lane', true)), browser)).toBe(false)
  expect(r.read(page(person('You'), person('Mira Lane', true)), browser)).toBe(true)
})

it('says what each reading gave in counts, never in names', () => {
  const r = reader()
  r.read(tiles('Rowan Vale', 'Mira Lane'))
  expect(r.notes).toEqual(['zoom seen=2 me=unknown others=yes'])
  r.read(windows)
  expect(r.notes.at(-1)).toBe('zoom seen=2 me=known others=yes')
  const p = createPreCallPresence(() => ({ stop() {} }), () => 10_000, () => [], state => r.notes.push(state))
  p.update({ ...prompt, app: 'Discord' }, { micApps: [], events: [] })
  expect(r.notes.at(-1)).toBe('app-not-read')
  expect(r.notes.join(' ')).not.toMatch(/Rowan|Mira/)
})

it('says why a reading could not be used', () => {
  let line!: (value: WatchLine) => void
  const notes: string[] = []
  const p = createPreCallPresence((_ids, onLine) => { line = onLine; return { stop() {} } }, () => 10_000, () => [], state => notes.push(state))
  p.update(prompt, reading)
  line({ t: 10_000, error: 'not-trusted' })
  line({ t: 10_000, error: 'no-call-window (search saw buttons, none a call control)' })
  line({ t: 10_000, error: 'no-call-window', hidden: true })
  line({ t: 4_000, app: id, windows: tiles('Rowan Vale', 'Mira Lane') })
  expect(notes).toEqual(['unread=not-trusted', 'unread=no-call-window', 'window-hidden', 'stale'])
  expect(p.present()).toBe(false)
})
