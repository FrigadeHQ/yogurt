import { afterEach, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openStore, type Store, type Person } from '../src/main/store'
import { migrateDirectory } from '../src/main/directory'
import { changeAttendee, initMeetings, linkEvent, refreshEventSnapshots } from '../src/main/meeting'
import { mergeBackup } from '../src/main/backup'

const stores: Store[] = [], paths: string[] = []
const fresh = (file = ':memory:') => { const s = openStore(file); stores.push(s); return s }
afterEach(() => { stores.splice(0).forEach(s => s.close()); paths.splice(0).forEach(p => rmSync(p, { recursive: true, force: true })) })
const room: Person = { name: 'Room (Willow, 2)', email: null }
const guest: Person = { name: 'River Finch', email: 'river@cedar.example' }
const meeting = (s: Store, attendees: Person[], extra = {}) => s.createMeeting({ title: 'Planning', startedAt: 100, endedAt: 200, state: 'done', eventId: null, app: null, attendees, ...extra })
const row = (s: Store, id: string) => s.db.prepare('SELECT * FROM meetings WHERE id = ?').get(id)!
const content = (s: Store) => ['notes', 'segments', 'recording_speakers'].map(t => s.db.prepare(`SELECT * FROM ${t} ORDER BY rowid`).all())
const sample = { ms: 1, participants: [room.name], speaking: [room.name], me: null }

it('removes the last heard room attendee immediately, keeps its transcript, and restores its ID on attendee Undo', () => {
  const s = fresh(), m = meeting(s, [room, guest], { eventId: 'calendar' })
  initMeetings(s)
  s.addSegments([{ meetingId: m.id, track: 'them', speaker: room.name, text: 'Keep these words.', startMs: 0, endMs: 10 }])
  s.saveRecordingSpeakers(m.id, [sample])
  s.setNotes(m.id, { mine: 'My notes', enhanced: 'My summary' })
  const person = s.directory.people().find(p => p.name === room.name)!
  // The reported database had just one heard link, despite both kinds of speaker evidence.
  s.db.prepare("DELETE FROM meeting_people WHERE person_id = ? AND source <> 'heard'").run(person.id)
  expect(s.db.prepare('SELECT source FROM meeting_people WHERE person_id = ?').all(person.id)).toEqual([{ source: 'heard' }])
  expect(s.directory.person(person.id)?.meetingCount).toBe(1)
  expect(s.directory.previewDelete('person', person.id).linkedMeetings).toEqual([m.id])
  const before = content(s)
  expect(changeAttendee(m.id, 'remove', room, 0)).toBe(true)
  expect(s.meeting(m.id)).toMatchObject({ keepAttendees: true, attendees: [guest] })
  expect(s.db.prepare('SELECT * FROM meeting_people WHERE person_id = ?').all(person.id)).toEqual([])
  for (let i = 0; i < 2; i++) {
    s.directory.ingestMeeting(row(s, m.id))
    s.directory.observeSpeakers(m.id, s.segments(m.id))
    s.directory.observeCallSamples(m.id, [sample])
    s.directory.observeAttendees(m.id, [room], 'confirmed')
  }
  expect(s.directory.people().some(p => p.id === person.id)).toBe(false)
  expect(s.directory.person(person.id)).toMatchObject({ listed: false, meetingCount: 0, lastMet: null })
  expect(s.directory.meetingIds('person', person.id)).toEqual([])
  expect(s.directory.previewDelete('person', person.id)).toMatchObject({ meetings: [], linkedMeetings: [] })
  expect(s.db.prepare('SELECT * FROM directory_ignored').all()).toEqual([])
  expect(content(s)).toEqual(before)
  expect(changeAttendee(m.id, 'add', room, 0)).toBe(true)
  expect(s.directory.attendeeId(m.id, room)).toBe(person.id)
  expect(s.directory.person(person.id)).toMatchObject({ listed: true, meetingCount: 1 })
})

it('repairs an already removed heard-only link on upgrade without changing meeting content, and is idempotent on reopen', () => {
  const path = mkdtempSync(join(tmpdir(), 'attendee-sync-')); paths.push(path)
  const file = join(path, 'fixture.db'), s = fresh(file), m = meeting(s, [room])
  const person = s.directory.people()[0]
  s.addSegments([{ meetingId: m.id, track: 'them', speaker: room.name, text: 'Original words.', startMs: 0, endMs: 10 }])
  s.saveRecordingSpeakers(m.id, [sample])
  s.db.prepare('UPDATE meetings SET attendees = ?, keep_attendees = 1 WHERE id = ?').run('[]', m.id)
  s.db.prepare("DELETE FROM meeting_people WHERE source <> 'heard'").run()
  s.db.exec('DROP TABLE directory_migration_counts; CREATE TABLE directory_migration_counts (name_only_joins INTEGER)')
  const before = [row(s, m.id), content(s)]
  // Even a stale link cannot affect a read or a deletion preview.
  expect(s.directory.meetingIds('person', person.id)).toEqual([])
  expect(s.directory.previewDelete('person', person.id).linkedMeetings).toEqual([])
  const reopened = fresh(file)
  expect(reopened.directory.people()).toEqual([])
  expect(reopened.directory.person(person.id)?.meetingCount).toBe(0)
  expect(reopened.db.prepare('SELECT * FROM meeting_people').all()).toEqual([])
  expect([row(reopened, m.id), content(reopened)]).toEqual(before)
  migrateDirectory(reopened.db)
  expect([row(reopened, m.id), content(reopened)]).toEqual(before)
  expect(reopened.directory.canonical('person', person.id)).toBe(person.id)
})

it.each(['email', 'alias', 'company', 'picture', 'name', 'me'] as const)('keeps a person with %s data after their last attendee link is removed', kind => {
  const s = fresh(), m = meeting(s, [room]), person = s.directory.people()[0]
  if (kind === 'email') s.directory.addEmail(person.id, 'room@cedar.example')
  if (kind === 'alias') s.directory.addAlias(person.id, 'Willow Annex')
  if (kind === 'company') s.directory.setCompany(person.id, null, 'Willow Studio')
  if (kind === 'picture') s.db.prepare('UPDATE directory_people SET picture = ? WHERE id = ?').run('fixture-picture', person.id)
  if (kind === 'name') s.directory.renamePerson(person.id, 'Willow Studio')
  if (kind === 'me') s.db.prepare('UPDATE directory_people SET is_me = 1 WHERE id = ?').run(person.id)
  s.updateMeeting(m.id, { attendees: [], keepAttendees: true })
  expect(s.directory.people().map(p => p.id)).toEqual([person.id])
  expect(s.directory.person(person.id)).toMatchObject({ meetingCount: 0, lastMet: null, listed: true })
  expect(s.directory.meetingIds('person', person.id)).toEqual([])
  if (kind === 'company') expect(s.directory.companies()[0]).toMatchObject({ peopleCount: 1, meetingCount: 0, lastMet: null })
})

it('hides a plain automatic identity, even with only an inferred company, without deleting its history', () => {
  const s = fresh(), m = meeting(s, [room]), person = s.directory.people()[0]
  const company = s.directory.createCompany('Willow')
  s.db.prepare('UPDATE directory_people SET company_id = ? WHERE id = ?').run(company, person.id)
  // Name-to-email joins can store the display name itself as an alias; it is not an extra identity.
  s.directory.addAlias(person.id, room.name)
  s.updateMeeting(m.id, { attendees: [], keepAttendees: true })
  expect(s.directory.people()).toEqual([])
  expect(s.directory.company(company)).toMatchObject({ peopleCount: 0, meetingCount: 0 })
  expect(s.directory.person(person.id)).toMatchObject({ id: person.id, listed: false })
})

it('deduplicates attendee spellings and sources for people and companies, and removes only the edited meeting', () => {
  const s = fresh(), first = meeting(s, [guest], { eventId: 'calendar' }), person = s.directory.people()[0]
  s.directory.addAlias(person.id, 'River on call')
  const second = meeting(s, [guest, { name: 'River on call', email: null }], { startedAt: 300 })
  s.directory.observeSpeakers(second.id, [{ track: 'them', speaker: 'River on call' }])
  expect(s.directory.person(person.id)).toMatchObject({ meetingCount: 2, lastMet: 300 })
  expect(s.directory.company(person.companyId!)).toMatchObject({ peopleCount: 1, meetingCount: 2, lastMet: 300 })
  s.updateMeeting(second.id, { attendees: [], keepAttendees: true })
  expect(s.directory.meetingIds('person', person.id)).toEqual([first.id])
  expect(s.directory.person(person.id)).toMatchObject({ listed: true, meetingCount: 1, lastMet: null })
  expect(s.directory.company(person.companyId!)).toMatchObject({ peopleCount: 1, meetingCount: 1, lastMet: null })
  expect(s.directory.previewDelete('person', person.id).linkedMeetings).toEqual([first.id])
  s.trashMeeting(first.id)
  expect(s.directory.person(person.id)).toMatchObject({ listed: true, meetingCount: 0 })
  expect(s.directory.previewDelete('person', person.id).linkedMeetings).toEqual(s.directory.meetingIds('person', person.id, true))
})

it('uses the same alias and email ownership matching for reads and deletion previews', () => {
  const s = fresh(), first = meeting(s, [guest]), person = s.directory.people()[0]
  s.directory.addAlias(person.id, 'River on call')
  const alias = meeting(s, [{ name: 'River on call', email: null }])
  s.directory.removeAlias(person.id, 'River on call')
  s.directory.renamePerson(person.id, 'River Vale')
  const other = meeting(s, [{ name: 'River Vale', email: 'different@fern.example' }])
  s.directory.addAlias(person.id, 'Later alias')
  const later = meeting(s, [])
  s.db.prepare('UPDATE meetings SET attendees = ? WHERE id = ?').run(JSON.stringify([{ name: 'Later alias', email: null }]), later.id)
  const ids = s.directory.meetingIds('person', person.id)
  expect(ids).toHaveLength(3)
  expect(ids).toEqual(expect.arrayContaining([first.id, alias.id, later.id]))
  expect(ids).not.toContain(other.id)
  expect(s.directory.person(person.id)?.meetingCount).toBe(3)
  expect(s.directory.previewDelete('person', person.id).linkedMeetings).toEqual(ids)
  s.directory.delete('person', person.id)
  expect(s.meeting(other.id)?.attendees).toEqual([{ name: 'River Vale', email: 'different@fern.example' }])
})

it('does not resurrect a removed attendee when undoing a merge or restoring old speaker metadata from a backup', () => {
  const s = fresh(), m = meeting(s, [room, guest]), source = s.directory.people().find(p => p.name === room.name)!, target = s.directory.people().find(p => p.name === guest.name)!
  const merged = s.directory.merge('person', source.id, target.id)
  s.updateMeeting(m.id, { attendees: [guest], keepAttendees: true })
  s.directory.undoMerge(merged.undo.token)
  expect(s.directory.person(source.id)).toMatchObject({ meetingCount: 0, listed: false })
  expect(s.directory.person(target.id)?.meetingCount).toBe(1)
  s.db.prepare('INSERT INTO meeting_people VALUES (?, ?, ?, ?)').run(m.id, `name:${room.name.toLowerCase()}`, source.id, 'heard')
  const into = fresh()
  mergeBackup(into.db, s.db)
  expect(into.directory.person(source.id)).toMatchObject({ meetingCount: 0, listed: false })
  expect(into.db.prepare('SELECT * FROM meeting_people WHERE person_id = ?').all(source.id)).toEqual([])
  expect(into.db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
})

it('respects attendee removals on calendar linking and refresh, and lets a new calendar meeting add them again', () => {
  const s = fresh(), m = meeting(s, [room, guest]); initMeetings(s)
  const person = s.directory.people().find(p => p.name === room.name)!
  const event = { id: 'calendar', title: 'Planning', start: 100, end: 200, attendees: [room, guest], url: null }
  changeAttendee(m.id, 'remove', room, 0)
  linkEvent(m.id, event); refreshEventSnapshots([{ ...event, title: 'Updated' }])
  expect(s.meeting(m.id)?.attendees).toEqual([guest])
  expect(s.directory.meetingIds('person', person.id)).toEqual([])
  s.directory.delete('person', person.id)
  const next = meeting(s, [])
  linkEvent(next.id, event)
  expect(s.meeting(next.id)?.attendees).toEqual([room, guest])
  expect(meeting(s, [room, guest], { eventId: 'new-calendar' }).attendees).toEqual([room, guest])
  expect(s.meeting(m.id)?.attendees).toEqual([guest])
})

it('keeps name-only addresses stable and lets a known email owner take precedence over a matching name', () => {
  const s = fresh(), address = { name: 'room@cedar.example', email: null }
  const first = meeting(s, [address]), second = meeting(s, [address])
  const automatic = s.directory.people()[0]
  expect(s.directory.people()).toHaveLength(1)
  expect(automatic.meetingCount).toBe(2)
  const owner = meeting(s, [{ name: 'Willow Studio', email: address.name }])
  const person = s.directory.people().find(p => p.emails.includes(address.name))!
  for (const id of [first.id, second.id]) s.directory.ingestMeeting(row(s, id))
  expect(s.directory.person(automatic.id)).toMatchObject({ listed: false, meetingCount: 0 })
  expect(s.directory.person(person.id)?.meetingCount).toBe(3)
  expect(s.directory.previewDelete('person', person.id).linkedMeetings).toEqual(s.directory.meetingIds('person', person.id))
  expect(s.directory.meetingIds('person', person.id)).toEqual(expect.arrayContaining([first.id, second.id, owner.id]))
  expect(s.db.prepare('SELECT DISTINCT person_id FROM meeting_people').all()).toEqual([{ person_id: person.id }])
})

it('rolls back the entire existing-directory repair if saved attendee JSON is invalid', () => {
  const s = fresh(), first = meeting(s, [room]), second = meeting(s, [])
  s.db.exec('DROP TABLE directory_migration_counts; CREATE TABLE directory_migration_counts (name_only_joins INTEGER)')
  s.db.prepare('UPDATE meetings SET attendees = ? WHERE id = ?').run('[]', first.id)
  s.db.prepare('UPDATE meetings SET attendees = ? WHERE id = ?').run('{', second.id)
  const before = s.db.prepare('SELECT * FROM meeting_people').all()
  expect(() => migrateDirectory(s.db)).toThrow()
  expect(s.db.prepare('SELECT * FROM meeting_people').all()).toEqual(before)
  expect(s.db.prepare('PRAGMA table_info(directory_migration_counts)').all().some(c => c.name === 'attendee_sync')).toBe(false)
})
