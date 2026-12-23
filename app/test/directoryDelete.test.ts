import { afterEach, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openStore, type Store, type Person } from '../src/main/store'
import { Directory, migrateDirectory } from '../src/main/directory'
import { applyDirectoryChange } from '../src/main/directoryChanges'
import { mergeBackup } from '../src/main/backup'

const stores: Store[] = [], paths: string[] = []
const fresh = (file = ':memory:') => { const s = openStore(file); stores.push(s); return s }
afterEach(() => { vi.useRealTimers(); stores.splice(0).forEach(s => s.close()); paths.splice(0).forEach(p => rmSync(p, { recursive: true, force: true })) })
const meeting = (s: Store, attendees: Person[], extra = {}) => s.createMeeting({ title: 'Planning', startedAt: 100, endedAt: 200, state: 'done', eventId: null, app: null, attendees, ...extra })
const room = { name: 'Willow Room (Bay, 2)', email: 'room@cedar.example' }
const guest = { name: 'Avery Vale', email: 'avery@fern.example' }
const rows = (s: Store, table: string) => s.db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all()
const content = (s: Store) => ['notes', 'segments', 'recording_speakers', 'people'].map(t => rows(s, t))
const directory = (s: Store) => ['directory_people', 'person_emails', 'person_aliases', 'meeting_people', 'companies', 'company_domains', 'directory_ignored'].map(t => rows(s, t).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))))
const remove = (s: Store, kind: 'person' | 'company', id: string, preview = false) => applyDirectoryChange(s, { action: `delete_${kind}`, id, preview })
const undo = (s: Store, result: ReturnType<typeof remove>) => applyDirectoryChange(s, { action: 'undo_merge', token: result.undo!.token })

it('previews, removes all saved identity spellings including trash, leaves other state untouched, and restores exactly', () => {
  const s = fresh(), first = meeting(s, [room, guest], { eventId: 'calendar', ownEmail: 'owner@cedar.example', keepAttendees: true })
  const person = s.directory.people().find(p => p.emails.includes(room.email))!
  s.directory.renamePerson(person.id, 'Willow Studio')
  s.directory.addEmail(person.id, 'alternate@cedar.example')
  s.directory.addAlias(person.id, 'Willow Annex')
  const second = meeting(s, [{ name: '  WILLOW   ANNEX ', email: null }, guest], { keepAttendees: false })
  const third = meeting(s, [{ name: 'Another label', email: ' ALTERNATE@CEDAR.EXAMPLE ' }])
  s.trashMeeting(third.id)
  const speakerOnly = meeting(s, [])
  s.addSegments([{ meetingId: speakerOnly.id, track: 'them', speaker: 'Willow Annex', text: 'Leave these words unchanged.', startMs: 0, endMs: 10 }])
  s.setNotes(first.id, { mine: 'Original notes', enhanced: 'Original summary', edited: true })
  s.setWrittenWith(first.id, 'original baseline')
  s.db.prepare('UPDATE meetings SET dismissed_attendees = ? WHERE id = ?').run('keep dismissal', first.id)
  // An alias can be added after a meeting was saved and must still remove that entry.
  s.db.prepare('UPDATE meetings SET attendees = ? WHERE id = ?').run('[ { "name": "WILLOW STUDIO", "email": null }, { "name": "Avery Vale", "email": "avery@fern.example" } ]', second.id)
  const before = directory(s), saved = rows(s, 'meetings'), unchanged = content(s)
  const preview = remove(s, 'person', person.id, true)
  expect(preview.preview).toMatchObject({ kind: 'person', id: person.id, meetings: expect.arrayContaining([first.id, second.id, third.id]) })
  expect(preview.preview).toHaveProperty('linkedMeetings', preview.preview!.meetings)
  expect(preview.preview!.meetings).not.toContain(speakerOnly.id)
  expect(preview.preview!.meetings).toHaveLength(3)
  expect(preview.undo).toBeUndefined(); expect(directory(s)).toEqual(before); expect(rows(s, 'meetings')).toEqual(saved)
  vi.useFakeTimers()
  const result = remove(s, 'person', person.id)
  expect(result.undo!.expiresAt).toBe(Date.now() + 8000)
  expect(s.directory.person(person.id)).toBeUndefined()
  expect(s.directory.people(true).some(p => p.id === person.id)).toBe(false)
  expect(s.meeting(first.id)!.attendees).toEqual([guest])
  expect(s.meeting(second.id)!.attendees).toEqual([guest])
  expect(JSON.parse(String(s.db.prepare('SELECT attendees FROM meetings WHERE id = ?').get(third.id)!.attendees))).toEqual([])
  expect(rows(s, 'meetings').map(({ attendees: _, ...rest }) => rest)).toEqual(saved.map(({ attendees: _, ...rest }) => rest))
  expect(content(s)).toEqual(unchanged)
  expect(rows(s, 'directory_ignored')).toEqual(expect.arrayContaining([{ kind: 'email', value: room.email }, { kind: 'name', value: 'willow room (bay, 2)' }, { kind: 'name', value: 'willow annex' }, { kind: 'name', value: 'willow studio' }]))
  expect(undo(s, result)).toEqual({ id: person.id })
  expect(rows(s, 'meetings')).toEqual(saved)
  expect(directory(s)).toEqual(before)
  expect(content(s)).toEqual(unchanged)
  expect(s.db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
})

it('persists exclusions through reopening, migration re-runs, calendar refreshes, new meetings, call names and transcript speakers', () => {
  const path = mkdtempSync(join(tmpdir(), 'directory-delete-')); paths.push(path)
  const s = fresh(join(path, 'fixture.db')), first = meeting(s, [room, guest])
  const person = s.directory.people().find(p => p.emails.includes(room.email))!
  s.directory.addAlias(person.id, 'Willow Annex')
  remove(s, 'person', person.id)
  const reopened = fresh(join(path, 'fixture.db'))
  migrateDirectory(reopened.db)
  const next = meeting(reopened, [{ name: 'Different label', email: ' ROOM@CEDAR.EXAMPLE ' }, { name: '  WILLOW   ANNEX ', email: null }, guest], { eventId: 'new-calendar' })
  expect(next.attendees).toEqual([guest])
  reopened.updateMeeting(first.id, { attendees: [room, guest] })
  expect(reopened.meeting(first.id)!.attendees).toEqual([guest])
  reopened.addSegments([{ meetingId: next.id, track: 'them', speaker: 'Willow Room (Bay, 2)', text: 'Keep this transcript.', startMs: 0, endMs: 1 }])
  reopened.saveRecordingSpeakers(next.id, [{ ms: 1, participants: ['WILLOW ANNEX'], speaking: [], me: null }])
  reopened.directory.observeAttendees(next.id, [{ name: 'Willow Annex', email: null }], 'confirmed')
  // Rebuilding from old speaker timelines must also respect the persisted exclusions.
  reopened.db.exec('DROP TABLE meeting_people; DROP TABLE person_aliases; DROP TABLE person_emails; DROP TABLE directory_people; DROP TABLE company_domains; DROP TABLE companies; DROP TABLE directory_migration_counts')
  migrateDirectory(reopened.db)
  const rebuilt = new Directory(reopened.db)
  expect(rebuilt.people(true).map(p => p.name)).toEqual([guest.name])
  expect(reopened.db.prepare('SELECT text FROM segments WHERE meeting_id = ?').get(next.id)!.text).toBe('Keep this transcript.')
})

it('does not infer rooms from name shape, but excludes a resource address in speaker evidence', () => {
  const s = fresh(), m = meeting(s, [{ name: room.name, email: null }])
  s.directory.observeSpeakers(m.id, [{ track: 'them', speaker: 'room@resource.calendar.google.com' }])
  expect(s.directory.people().map(p => p.name)).toEqual([room.name])
})

it('leaves other known email owners with a shared name alone', () => {
  const s = fresh(), m = meeting(s, [room, { name: room.name, email: 'different@fern.example' }])
  const person = s.directory.people().find(p => p.emails.includes(room.email))!
  remove(s, 'person', person.id)
  expect(s.meeting(m.id)!.attendees).toHaveLength(1)
  expect(meeting(s, [{ name: room.name, email: 'different@fern.example' }]).attendees).toHaveLength(1)
  expect(s.directory.people()).toHaveLength(1)
})

it('deletes a company, frees and ignores domains, keeps people and meetings, and restores exact memberships and domain order', () => {
  const s = fresh(), m = meeting(s, [room, { name: 'Rowan Moss', email: 'rowan@cedar.example' }, guest])
  const company = s.directory.companies().find(c => c.domains.includes('cedar.example'))!
  s.directory.addDomain(company.id, 'cedar.test')
  const before = directory(s), saved = rows(s, 'meetings'), unchanged = content(s)
  const preview = remove(s, 'company', company.id, true)
  expect(preview.preview).toMatchObject({ kind: 'company', domains: ['cedar.example', 'cedar.test'], people: expect.any(Array), meetings: [] })
  expect(directory(s)).toEqual(before)
  const result = remove(s, 'company', company.id)
  expect(s.directory.company(company.id)).toBeUndefined()
  expect(s.directory.people().filter(p => p.emails.some(e => e.endsWith('@cedar.example'))).every(p => p.companyId === null)).toBe(true)
  expect(rows(s, 'meetings')).toEqual(saved); expect(content(s)).toEqual(unchanged)
  s.directory.ingestMeeting(s.db.prepare('SELECT * FROM meetings WHERE id = ?').get(m.id)!)
  const later = meeting(s, [{ name: 'River Finch', email: 'river@cedar.test' }])
  expect(s.directory.people().find(p => p.name === 'River Finch')!.companyId).toBeNull()
  undo(s, result)
  expect(s.directory.company(company.id)!.domains).toEqual(['cedar.example', 'cedar.test'])
  expect(directory(s).map((table, i) => i === 0 ? table.filter(p => p.name !== 'River Finch') : i === 1 ? table.filter(p => p.email !== 'river@cedar.test') : i === 3 ? table.filter(p => p.meeting_id !== later.id) : table)).toEqual(before)
  expect(rows(s, 'directory_ignored')).toEqual([])
  expect(s.directory.people().find(p => p.name === 'River Finch')!.companyId).toBeNull()
})

it('allows a freed domain to be explicitly claimed and refuses a conflicting Undo without partial changes', () => {
  const s = fresh(); meeting(s, [room])
  const company = s.directory.companies()[0], result = remove(s, 'company', company.id)
  const other = s.directory.createCompany('Willow Studio')
  s.directory.addDomain(other, 'cedar.example')
  const before = directory(s)
  expect(() => undo(s, result)).toThrow('conflict')
  expect(directory(s)).toEqual(before)
  expect(meeting(s, [guest, { name: 'River Finch', email: 'river@cedar.example' }]).attendees).toHaveLength(2)
  expect(s.directory.people().find(p => p.name === 'River Finch')!.companyId).toBe(other)
})

it('protects self including merged IDs, validates preview and IDs, and expires or replaces Undo', () => {
  const s = fresh(); meeting(s, [room, guest, { name: 'Owner', email: 'owner@cedar.example' }], { eventId: 'calendar', ownEmail: 'owner@cedar.example' })
  const me = s.directory.people()[0], person = s.directory.people().find(p => p.emails.includes(room.email))!
  const before = directory(s)
  for (const preview of [true, false]) expect(() => remove(s, 'person', me.id, preview)).toThrow('self')
  for (const preview of [undefined, null, 'true', 0]) expect(() => applyDirectoryChange(s, { action: 'delete_person', id: person.id, preview })).toThrow('invalid')
  for (const id of ['', 'bad/id', 'x'.repeat(65), {}, null]) expect(() => applyDirectoryChange(s, { action: 'delete_company', id, preview: false })).toThrow('invalid')
  expect(() => remove(s, 'person', 'missing')).toThrow('missing')
  expect(directory(s)).toEqual(before)
  vi.useFakeTimers()
  const removed = remove(s, 'person', person.id)
  vi.advanceTimersByTime(8001)
  expect(() => undo(s, removed)).toThrow('expired')
  const other = s.directory.people().find(p => p.emails.includes(guest.email))!
  const merged = s.directory.merge('person', me.id, other.id)
  expect(() => remove(s, 'person', other.id)).toThrow('self')
  expect(() => remove(s, 'person', me.id)).toThrow('missing')
  const company = remove(s, 'company', other.companyId!)
  expect(() => s.directory.undoMerge(merged.undo.token)).toThrow('expired')
  undo(s, company)
})

it('refuses to overwrite later attendee edits and retains pre-existing shared exclusions on Undo', () => {
  const s = fresh(), m = meeting(s, [room, guest]), person = s.directory.people().find(p => p.emails.includes(room.email))!
  s.db.prepare('INSERT INTO directory_ignored VALUES (?, ?)').run('name', 'previous exclusion')
  s.directory.addAlias(person.id, 'Previous Exclusion')
  const result = remove(s, 'person', person.id)
  s.updateMeeting(m.id, { attendees: [guest, { name: 'River Finch', email: null }] })
  const before = directory(s)
  expect(() => undo(s, result)).toThrow('conflict'); expect(directory(s)).toEqual(before)
  s.updateMeeting(m.id, { attendees: [guest] })
  undo(s, result)
  expect(rows(s, 'directory_ignored')).toEqual([{ kind: 'name', value: 'previous exclusion' }])
})

it('upgrades an existing directory atomically without rebuilding it or touching meeting content', () => {
  const s = fresh(); meeting(s, [room, guest]); const before = rows(s, 'meetings')
  s.db.exec('DROP TABLE directory_ignored; ALTER TABLE directory_people DROP COLUMN deleted_at; ALTER TABLE companies DROP COLUMN deleted_at')
  migrateDirectory(s.db)
  expect(s.directory.people()).toHaveLength(2)
  expect(rows(s, 'directory_ignored')).toEqual([])
  expect(rows(s, 'meetings')).toEqual(before)
  migrateDirectory(s.db)
  expect(s.directory.people()).toHaveLength(2)
})

it('keeps deleted identities and domains excluded when importing a backup', () => {
  const from = fresh(), into = fresh(); meeting(from, [room, guest])
  const person = from.directory.people().find(p => p.emails.includes(room.email))!
  remove(from, 'person', person.id); remove(from, 'company', person.companyId!)
  mergeBackup(into.db, from.db)
  expect(into.directory.people().map(p => p.name)).toEqual([guest.name])
  expect(meeting(into, [room]).attendees).toEqual([])
  meeting(into, [{ name: 'River Finch', email: 'river@cedar.example' }])
  expect(into.directory.people().find(p => p.name === 'River Finch')!.companyId).toBeNull()
  expect(into.db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
})

it('ignores an address shown as a name-only call participant or transcript speaker after deletion', () => {
  const s = fresh(), m = meeting(s, [room, guest])
  const person = s.directory.people().find(p => p.emails.includes(room.email))!
  remove(s, 'person', person.id)
  const next = meeting(s, [{ name: 'ROOM@CEDAR.EXAMPLE', email: null }, guest])
  expect(next.attendees).toEqual([guest])
  s.directory.observeSpeakers(m.id, [{ track: 'them', speaker: 'room@cedar.example' }])
  s.saveRecordingSpeakers(m.id, [{ ms: 2, participants: [' ROOM@CEDAR.EXAMPLE '], speaking: [], me: null }])
  expect(s.directory.people().map(p => p.name)).toEqual([guest.name])
})

it('deletes a name-only call attendee, removing saved aliases and restoring attendee evidence on Undo', () => {
  const s = fresh(), m = meeting(s, [])
  s.saveRecordingSpeakers(m.id, [{ ms: 1, participants: [room.name], speaking: [], me: null }])
  expect(s.directory.people()).toEqual([])
  s.updateMeeting(m.id, { attendees: [{ name: room.name, email: null }] })
  const person = s.directory.people()[0]
  expect(person.emails).toEqual([])
  s.directory.addAlias(person.id, 'Willow Annex')
  const saved = meeting(s, [{ name: 'Willow Annex', email: null }, guest])
  const before = directory(s), result = remove(s, 'person', person.id)
  expect(result.preview).toMatchObject({ meetings: expect.arrayContaining([m.id, saved.id]), linkedMeetings: expect.arrayContaining([m.id, saved.id]) })
  expect(result.preview!.meetings).toHaveLength(2)
  expect(s.meeting(saved.id)!.attendees).toEqual([guest])
  s.directory.observeSpeakers(m.id, [{ track: 'them', speaker: room.name }])
  expect(s.directory.people().map(p => p.name)).toEqual([guest.name])
  undo(s, result)
  expect(directory(s)).toEqual(before)
})
