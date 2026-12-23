import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { openStore, type Store } from '../src/main/store'
import { hookDirectory } from '../src/main/directoryIpc'

const handlers = new Map<string, (...args: unknown[]) => any>()
vi.mock('electron', () => ({ default: {}, app: { getLocale: () => 'en-US' },
  ipcMain: { handle: (channel: string, handler: (...args: unknown[]) => unknown) => handlers.set(channel, handler) },
}))
const change = (input: unknown) => handlers.get('directory:change')!({}, input)
const changed = vi.fn()
const snapshot = () => ['directory_people', 'person_emails', 'person_aliases', 'person_other_companies', 'companies', 'company_domains', 'meeting_people'].map(table => store.db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all())
let store: Store
beforeEach(() => {
  store = openStore(':memory:')
  for (const [name, email] of [['Avery Vale', 'avery@cedar.example'], ['Rowan Moss', 'rowan@fern.example'], ['River Finch', 'river@birch.example']]) {
    store.createMeeting({ title: 'Planning', startedAt: 100, endedAt: 200, eventId: null, app: null, state: 'done', attendees: [{ name, email }] })
  }
  hookDirectory({ store, changed })
})
afterEach(() => { store.close(); changed.mockClear(); handlers.clear(); vi.useRealTimers() })

it.each(['person', 'company'] as const)('validates keep before previewing or merging a %s over IPC', kind => {
  const [first, second, third] = kind === 'person' ? store.directory.people() : store.directory.companies()
  const action = kind === 'person' ? 'merge_people' : 'merge_companies', before = snapshot()
  for (const preview of [true, false]) {
    for (const keep of [undefined, null, 1, {}, '', ' ', 'x'.repeat(65), 'bad/id', third.id]) {
      expect(change({ action, source: first.id, target: second.id, keep, preview })).toEqual({ ok: false, error: 'invalid' })
    }
    expect(change({ action, source: first.id, target: first.id, keep: first.id, preview })).toEqual({ ok: false, error: 'invalid' })
  }
  for (const preview of [undefined, null, 'false']) expect(change({ action, source: first.id, target: second.id, keep: first.id, preview })).toEqual({ ok: false, error: 'invalid' })
  expect(snapshot()).toEqual(before)
  expect(changed).not.toHaveBeenCalled()
})

it.each([
  ['person', 0], ['person', 1], ['company', 0], ['company', 1],
] as const)('previews, keeps either %s (%s) and undoes through IPC', (kind, keepIndex) => {
  vi.useFakeTimers()
  const pair = (kind === 'person' ? store.directory.people() : store.directory.companies()).slice(0, 2)
  const kept = pair[keepIndex], moved = pair[1 - keepIndex]
  const input = { action: kind === 'person' ? 'merge_people' : 'merge_companies', source: pair[0].id, target: pair[1].id, keep: kept.id }
  const before = snapshot(), preview = change({ ...input, preview: true })
  expect(preview).toMatchObject({ ok: true, value: { preview: { kind, source: { id: moved.id, name: moved.name }, target: { id: kept.id, name: kept.name }, meetings: store.directory.meetingIds(kind, moved.id) } } })
  expect(preview.value.undo).toBeUndefined()
  expect(snapshot()).toEqual(before)
  expect(changed).not.toHaveBeenCalled()
  const result = change({ ...input, preview: false })
  expect(result).toMatchObject({ ok: true, value: { id: kept.id, preview: preview.value.preview, undo: { expiresAt: Date.now() + 8000 } } })
  expect(store.directory.canonical(kind, moved.id)).toBe(kept.id)
  if (kind === 'person') expect(store.directory.person(kept.id)).toMatchObject({ name: kept.name, aliases: [moved.name], meetingCount: 2 })
  else expect(store.directory.company(kept.id)).toMatchObject({ name: kept.name, peopleCount: 2, meetingCount: 2 })
  expect(changed).toHaveBeenCalledTimes(1)
  expect(change({ action: 'undo_merge', token: result.value.undo.token }).ok).toBe(true)
  expect(store.directory.canonical(kind, moved.id)).toBe(moved.id)
  expect(store.directory.meetingIds(kind, moved.id)).toHaveLength(1)
  expect(changed).toHaveBeenCalledTimes(2)
})

it.each(['person', 'company'] as const)('previews, deletes and restores a %s over IPC', kind => {
  const entity = (kind === 'person' ? store.directory.people() : store.directory.companies())[0]
  const before = snapshot(), meetings = store.db.prepare('SELECT * FROM meetings ORDER BY id').all()
  const action = `delete_${kind}`
  for (const preview of [undefined, 'true', null]) expect(change({ action, id: entity.id, preview })).toEqual({ ok: false, error: 'invalid' })
  expect(change({ action, id: 'missing', preview: true })).toEqual({ ok: false, error: 'missing' })
  const preview = change({ action, id: entity.id, preview: true })
  expect(preview).toMatchObject({ ok: true, value: { preview: { kind, id: entity.id } } })
  expect(snapshot()).toEqual(before); expect(changed).not.toHaveBeenCalled()
  const result = change({ action, id: entity.id, preview: false })
  expect(result).toMatchObject({ ok: true, value: { preview: preview.value.preview, undo: { token: expect.any(String) } } })
  expect(store.directory.canonical(kind, entity.id)).toBeNull()
  expect(changed).toHaveBeenCalledTimes(1)
  expect(change({ action: 'undo_merge', token: result.value.undo.token })).toEqual({ ok: true, value: { id: entity.id } })
  expect(snapshot().map(table => table.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))))).toEqual(before.map(table => table.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))))
  expect(store.db.prepare('SELECT * FROM meetings ORDER BY id').all()).toEqual(meetings)
  expect(changed).toHaveBeenCalledTimes(2)
})

it('refuses self deletion and reports attendee evidence without using it as a listing filter', () => {
  const m = store.createMeeting({ title: 'Invitation', startedAt: 300, endedAt: 400, eventId: 'calendar', ownEmail: 'owner@cedar.example', app: null, state: 'done', attendees: [{ name: 'Owner', email: 'owner@cedar.example' }, { name: 'Invited Guest', email: 'guest@cedar.example' }] })
  const me = store.directory.people()[0]
  expect(me.isMe).toBe(true)
  expect(change({ action: 'delete_person', id: me.id, preview: false })).toEqual({ ok: false, error: 'self' })
  expect(changed).not.toHaveBeenCalled()
  const read = () => handlers.get('directory:attendees')!({}, m.id)
  expect(read().sources).toEqual(['invited', 'invited'])
  expect(handlers.get('directory:list')!({}).people.find((p: any) => p.name === 'Invited Guest').listed).toBe(true)
  const company = handlers.get('directory:company')!({}, me.companyId)
  expect(company.people.some((p: any) => p.name === 'Invited Guest')).toBe(true)
  store.directory.observeSpeakers(m.id, [{ track: 'them', speaker: 'Invited Guest' }])
  expect(read().sources).toEqual(['invited', 'heard'])
  store.updateMeeting(m.id, { attendees: m.attendees, keepAttendees: true })
  expect(read().sources).toEqual(['confirmed', 'confirmed'])
  store.trashMeeting(m.id)
  expect(store.directory.people().find(p => p.name === 'Invited Guest')).toMatchObject({ listed: true, meetingCount: 0 })
  expect(store.directory.people()[0].id).toBe(me.id)
})

it('reports the same saved attendee membership in IPC detail, company, list and delete confirmation', () => {
  const person = store.directory.people()[0], meeting = store.directory.meetingIds('person', person.id)[0]
  store.directory.observeSpeakers(meeting, [{ track: 'them', speaker: person.name }])
  store.updateMeeting(meeting, { attendees: [], keepAttendees: true })
  const detail = handlers.get('directory:person')!({}, person.id)
  expect(detail).toMatchObject({ meetingCount: 0, meetings: [], listed: true })
  expect(handlers.get('directory:list')!({}).people.find((p: any) => p.id === person.id)).toMatchObject({ meetingCount: 0, listed: true })
  expect(handlers.get('directory:company')!({}, person.companyId)).toMatchObject({ meetingCount: 0, peopleCount: 1, meetings: [] })
  expect(change({ action: 'delete_person', id: person.id, preview: true })).toMatchObject({ ok: true, value: { preview: { meetings: [], linkedMeetings: [] } } })
})

it('checks new companies from attendees and edits without opening People, including mid-backfill', async () => {
  const { companyLogos } = await import('../src/main/companyLogos')
  const fetch = vi.fn(async (_domain: string): Promise<Buffer | null> => null)
  const logos = companyLogos(store.db, vi.fn(), fetch, async () => null)
  hookDirectory({ store, changed, logos })
  const started = logos.enable(true)
  store.createMeeting({ title: 'Call', startedAt: 410, endedAt: 500, eventId: null, app: null, state: 'done', attendees: [{ name: 'Ivy', email: 'ivy@oak.example' }] })
  await started
  await new Promise(resolve => setImmediate(resolve))
  store.directory.addDomain(store.directory.createCompany('Elm'), 'elm.example')
  await new Promise(resolve => setImmediate(resolve))
  expect(fetch.mock.calls.map(([name]) => name).sort()).toEqual(['birch.example', 'cedar.example', 'elm.example', 'fern.example', 'oak.example'])
  await logos.enable(false)
  store.directory.addDomain(store.directory.createCompany('Pine'), 'pine.example')
  await new Promise(resolve => setImmediate(resolve))
  expect(fetch).toHaveBeenCalledTimes(5)
})

it('uploads to an empty company, replaces website logos and remembers removals through restarts', async () => {
  const { companyLogos } = await import('../src/main/companyLogos')
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
  const image = new Uint8Array(Buffer.from(png, 'base64')), uploaded = 'data:image/png;base64,' + png
  const decode = vi.fn(async (): Promise<string | null> => uploaded)
  const fetch = vi.fn(async () => Buffer.from(image))
  const auto = companyLogos(store.db, vi.fn(), fetch, async () => uploaded + 'A')
  hookDirectory({ store, changed, logos: auto, encode: decode })
  const edit = (id: string, bytes: unknown) => handlers.get('directory:set-logo')!({}, id, bytes)
  const blank = store.directory.createCompany('No website'), id = store.directory.companies().find(c => c.domains.length)!.id
  expect(await edit(blank, image)).toBe(true)
  await auto.enable(true)
  expect(await edit(id, image)).toBe(true)
  for (const bad of [undefined, '', '/tmp/x', {}, new Uint8Array(), new Uint8Array(262145), Buffer.from('<svg/>')]) expect(await edit(id, bad)).toBe(false)
  expect(decode).toHaveBeenCalledTimes(2)
  decode.mockResolvedValueOnce(null)
  expect(await edit(id, image)).toBe(false)
  expect(auto.list(store.directory.companies()).find(c => c.id === id)?.picture).toBe(uploaded)
  expect(await edit(id, null)).toBe(true)
  await auto.enable(false)
  fetch.mockClear()
  const after = companyLogos(store.db, vi.fn(), fetch, async () => uploaded)
  await after.enable(true)
  expect(fetch).toHaveBeenCalledTimes(2)
  expect(after.list(store.directory.companies()).find(c => c.id === id)?.picture).toBeNull()
  expect(store.directory.company(blank)?.picture).toBe(uploaded)
  expect(changed).toHaveBeenCalledTimes(3)
})

it('discards a pending replacement if a newer edit removes the logo while it decodes', async () => {
  const id = store.directory.companies()[0].id
  const bytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
  const png = 'data:image/png;base64,' + bytes.toString('base64')
  store.directory.setCompanyLogo(id, png)
  const encode = async () => { store.directory.setCompanyLogo(id, null); return png }
  hookDirectory({ store, changed, encode })
  await handlers.get('directory:set-logo')!({}, id, bytes)
  expect(store.directory.company(id)?.picture).toBeNull()
  expect(changed).not.toHaveBeenCalled()
})

it('adds a work email without changing person meetings and lists the same person at the second company', () => {
  const person = store.directory.people().find(p => p.name === 'Avery Vale')!
  const read = () => handlers.get('directory:person')!({}, person.id)
  const meetings = read().meetings
  expect(change({ action: 'add_person_email', id: person.id, email: 'avery@fern.example' }).ok).toBe(true)
  const fern = store.directory.companies().find(c => c.domains.includes('fern.example'))!
  expect(read()).toMatchObject({ meetings, companyIds: [person.companyId, fern.id] })
  const company = handlers.get('directory:company')!({}, fern.id)
  expect(company.people.map((p: { id: string }) => p.id)).toContain(person.id)
  expect(company.meetings).toHaveLength(1)
  expect(company.meetings[0].id).not.toEqual(meetings[0].id)
  expect(change({ action: 'remove_person_email', id: person.id, email: 'avery@fern.example' }).ok).toBe(true)
  expect(read()).toMatchObject({ meetings, companyIds: [person.companyId] })
})
