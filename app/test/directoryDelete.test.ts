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
const directory = (s: Store) => ['directory_people', 'person_emails', 'person_aliases', 'meeting_people', 'companies', 'company_domains', 'directory_ignored', 'unlinked_attendees'].map(t => rows(s, t).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))))
const remove = (s: Store, kind: 'person' | 'company', id: string, preview = false) => applyDirectoryChange(s, { action: `delete_${kind}`, id, preview })
const undo = (s: Store, result: ReturnType<typeof remove>) => applyDirectoryChange(s, { action: 'undo_merge', token: result.undo!.token })

it('removes only the profile, preserves meetings including Trash and speaker lines, and restores exactly', () => {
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
  s.addSegments([{ meetingId: first.id, track: 'them', speaker: room.name, text: 'I was here.', startMs: 0, endMs: 10 }])
  s.setNotes(first.id, { mine: 'Original notes', enhanced: 'Original summary', edited: true })
  s.setWrittenWith(first.id, 'original baseline')
  s.db.prepare('UPDATE meetings SET dismissed_attendees = ? WHERE id = ?').run('keep dismissal', first.id)
  // An alias can be added after a meeting was saved and still counts as a linked meeting.
  s.db.prepare('UPDATE meetings SET attendees = ? WHERE id = ?').run('[ { "name": "WILLOW STUDIO", "email": null }, { "name": "Avery Vale", "email": "avery@fern.example" } ]', second.id)
  const before = directory(s), saved = rows(s, 'meetings'), unchanged = content(s)
  const preview = remove(s, 'person', person.id, true)
  expect(preview.preview).toMatchObject({ kind: 'person', id: person.id, meetings: [], linkedMeetings: expect.arrayContaining([first.id, second.id, third.id]) })
  expect(preview.preview).toHaveProperty('linkedMeetings', expect.not.arrayContaining([speakerOnly.id]))
  expect(preview.preview).toHaveProperty('linkedMeetings.length', 3)
  expect(preview.undo).toBeUndefined(); expect(directory(s)).toEqual(before); expect(rows(s, 'meetings')).toEqual(saved)
  vi.useFakeTimers()
  const result = remove(s, 'person', person.id)
  expect(result.undo!.expiresAt).toBe(Date.now() + 8000)
  expect(s.directory.person(person.id)).toBeUndefined()
  expect(s.directory.people(true).some(p => p.id === person.id)).toBe(false)
  expect(rows(s, 'meetings')).toEqual(saved)
  expect(content(s)).toEqual(unchanged)
  expect(rows(s, 'directory_ignored')).toEqual([])
  expect(undo(s, result)).toEqual({ id: person.id })
  expect(rows(s, 'meetings')).toEqual(saved)
  expect(directory(s)).toEqual(before)
  expect(content(s)).toEqual(unchanged)
  expect(s.db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
})

it('keeps old attendance through restart, calendar refresh, speaker updates and rebuild without recreating the profile', () => {
  const path = mkdtempSync(join(tmpdir(), 'directory-delete-')); paths.push(path)
  const s = fresh(join(path, 'fixture.db')), first = meeting(s, [room, guest])
  const person = s.directory.people().find(p => p.emails.includes(room.email))!
  s.directory.addAlias(person.id, 'Willow Annex')
  remove(s, 'person', person.id)
  const reopened = fresh(join(path, 'fixture.db'))
  migrateDirectory(reopened.db)
  reopened.updateMeeting(first.id, { attendees: [room, guest] })
  expect(reopened.meeting(first.id)!.attendees).toEqual([room, guest])
  reopened.addSegments([{ meetingId: first.id, track: 'them', speaker: room.name, text: 'Keep this transcript.', startMs: 0, endMs: 1 }])
  reopened.saveRecordingSpeakers(first.id, [{ ms: 1, participants: ['WILLOW ANNEX'], speaking: [], me: null }])
  reopened.directory.observeAttendees(first.id, [room], 'confirmed')
  expect(reopened.directory.people(true).map(p => p.name)).toEqual([guest.name])
  reopened.db.exec('DROP TABLE meeting_people; DROP TABLE person_aliases; DROP TABLE person_emails; DROP TABLE directory_people; DROP TABLE company_domains; DROP TABLE companies; DROP TABLE directory_migration_counts')
  migrateDirectory(reopened.db)
  const rebuilt = new Directory(reopened.db)
  expect(rebuilt.people(true).map(p => p.name)).toEqual([guest.name])
  expect(reopened.db.prepare('SELECT text FROM segments WHERE meeting_id = ?').get(first.id)!.text).toBe('Keep this transcript.')
})

it('allows a future meeting to recreate a profile by email without bringing back deleted nicknames', () => {
  const s = fresh(), first = meeting(s, [room]), original = s.directory.people()[0]
  s.directory.addAlias(original.id, 'Willow Annex')
  remove(s, 'person', original.id)
  const next = meeting(s, [{ name: 'Different label', email: ' ROOM@CEDAR.EXAMPLE ' }], { eventId: 'new-calendar' })
  expect(next.attendees).toHaveLength(1)
  const returned = s.directory.people()[0]
  expect(returned.id).not.toBe(original.id)
  expect(returned.aliases).not.toContain('Willow Annex')
  expect(s.directory.meetingIds('person', returned.id).sort()).toEqual([first.id, next.id].sort())
  expect(meeting(s, [{ name: 'Willow Annex', email: null }]).attendees).toHaveLength(1)
})

it('keeps invited and confirmed attendance distinct after deletion, a return, repeated deletion and Undo', () => {
  const s = fresh(), attended = meeting(s, [guest]), invited = meeting(s, [guest], { eventId: 'calendar', startedAt: 300, endedAt: 400 })
  const original = s.directory.people()[0]
  expect(original.lastMet).toBe(100)
  remove(s, 'person', original.id)
  expect(s.directory.attendeeSources(attended.id, [guest])).toEqual(['confirmed'])
  expect(s.directory.attendeeSources(invited.id, [guest])).toEqual(['invited'])
  meeting(s, [guest], { eventId: 'future-calendar', startedAt: 500, endedAt: 600 })
  const returned = s.directory.people()[0]
  expect(returned).toMatchObject({ meetingCount: 3, lastMet: 100 })
  const before = directory(s)
  undo(s, remove(s, 'person', returned.id))
  expect(directory(s)).toEqual(before)
  expect(s.directory.person(returned.id)).toMatchObject({ meetingCount: 3, lastMet: 100 })
})

it('does not assign old name-only attendance to a new namesake and allows an explicit re-add', () => {
  const s = fresh(), name = { name: 'Alex Gray', email: null }, first = meeting(s, [name, guest])
  remove(s, 'person', s.directory.people().find(p => p.name === name.name)!.id)
  const next = meeting(s, [name])
  const other = s.directory.people().find(p => p.name === name.name)!
  expect(s.directory.meetingIds('person', other.id)).toEqual([next.id])
  s.updateMeeting(first.id, { attendees: [guest] })
  s.updateMeeting(first.id, { attendees: [name, guest] })
  expect(s.directory.meetingIds('person', other.id).sort()).toEqual([first.id, next.id].sort())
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
  expect(s.meeting(m.id)!.attendees).toHaveLength(2)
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

it('refuses to overwrite later attendee edits and retains company domain exclusions on Undo', () => {
  const s = fresh(), m = meeting(s, [room, guest]), person = s.directory.people().find(p => p.emails.includes(room.email))!
  s.db.prepare('INSERT INTO directory_ignored VALUES (?, ?)').run('domain', 'previous.example')
  const result = remove(s, 'person', person.id)
  s.updateMeeting(m.id, { attendees: [guest, { name: 'River Finch', email: null }] })
  const before = directory(s)
  expect(() => undo(s, result)).toThrow('conflict'); expect(directory(s)).toEqual(before)
  expect(s.meeting(m.id)?.attendees).toEqual([guest, { name: 'River Finch', email: null }])
  s.updateMeeting(m.id, { attendees: [room, guest] })
  expect(() => undo(s, result)).toThrow('conflict')
  expect(s.directory.resolve(room)).not.toBe(person.id)
  expect(rows(s, 'directory_ignored')).toEqual([{ kind: 'domain', value: 'previous.example' }])
})

it('upgrades an existing directory atomically without rebuilding it or touching meeting content', () => {
  const s = fresh(); meeting(s, [room, guest]); const before = rows(s, 'meetings')
  s.db.exec('DROP TABLE directory_ignored; DROP TABLE unlinked_attendees; ALTER TABLE directory_people DROP COLUMN deleted_at; ALTER TABLE companies DROP COLUMN deleted_at')
  migrateDirectory(s.db)
  expect(s.directory.people()).toHaveLength(2)
  expect(rows(s, 'directory_ignored')).toEqual([])
  expect(rows(s, 'meetings')).toEqual(before)
  migrateDirectory(s.db)
  expect(s.directory.people()).toHaveLength(2)
})

it('retires old name and email blocks on upgrade and backup import, retaining domains', () => {
  const s = fresh(), into = fresh()
  s.db.exec("INSERT INTO directory_ignored VALUES ('name', 'avery vale'), ('email', 'avery@fern.example'), ('domain', 'fern.example')")
  meeting(s, [room])
  mergeBackup(into.db, s.db)
  migrateDirectory(s.db)
  for (const store of [s, into]) {
    expect(rows(store, 'directory_ignored')).toEqual([{ kind: 'domain', value: 'fern.example' }])
    expect(meeting(store, [guest]).attendees).toEqual([guest])
    expect(store.directory.people().find(p => p.name === guest.name)?.companyId).toBeNull()
  }
})

it('keeps profiles detached on backup import but allows future attendees, preserving company exclusions', () => {
  const from = fresh(), into = fresh(), original = meeting(from, [room, guest])
  const person = from.directory.people().find(p => p.emails.includes(room.email))!
  remove(from, 'person', person.id); remove(from, 'company', person.companyId!)
  mergeBackup(into.db, from.db)
  expect(into.directory.people().map(p => p.name)).toEqual([guest.name])
  expect(into.meeting(original.id)?.attendees).toEqual([room, guest])
  expect(meeting(into, [room]).attendees).toEqual([room])
  meeting(into, [{ name: 'River Finch', email: 'river@cedar.example' }])
  expect(into.directory.people().find(p => p.name === 'River Finch')!.companyId).toBeNull()
  expect(into.db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
})

it('allows an email shown as a name on a later call but keeps earlier speaker evidence unchanged', () => {
  const s = fresh(), m = meeting(s, [room, guest])
  const person = s.directory.people().find(p => p.emails.includes(room.email))!
  remove(s, 'person', person.id)
  s.directory.observeSpeakers(m.id, [{ track: 'them', speaker: 'room@cedar.example' }])
  s.saveRecordingSpeakers(m.id, [{ ms: 2, participants: [' ROOM@CEDAR.EXAMPLE '], speaking: [], me: null }])
  expect(s.directory.people().map(p => p.name)).toEqual([guest.name])
  const next = meeting(s, [{ name: 'ROOM@CEDAR.EXAMPLE', email: null }, guest])
  expect(next.attendees).toHaveLength(2)
  expect(s.directory.people()).toHaveLength(2)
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
  expect(result.preview).toMatchObject({ meetings: [], linkedMeetings: expect.arrayContaining([m.id, saved.id]) })
  expect(result.preview).toHaveProperty('linkedMeetings.length', 2)
  expect(s.meeting(saved.id)!.attendees).toEqual(saved.attendees)
  s.directory.observeSpeakers(m.id, [{ track: 'them', speaker: room.name }])
  expect(s.directory.people().map(p => p.name)).toEqual([guest.name])
  undo(s, result)
  expect(directory(s)).toEqual(before)
})
