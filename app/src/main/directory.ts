import { norm, type CallSample } from './callNames/attribute'
import { randomUUID } from 'node:crypto'
import type { DatabaseSync, StatementSync } from 'node:sqlite'
import { companyDomain, isRoom, matchingOwnEmail, mergeNamedPeople, normalizedEmail, resolvedPersonName } from '../shared/people'
import { AUDIO_SPEAKER } from '../shared/audioUpload'
import { DirectoryError, isCompanyLogo, directoryNameKey as key, type AttendanceSource, type DirectoryCompany, type DirectoryPerson, type MergePreview, type DeletePreview } from '../shared/directory'
import type { Person } from './store'
import { speakerName } from './speakerName'

type Row = Record<string, any>
const metTime = 'CASE WHEN m.event_id IS NOT NULL THEN COALESCE(m.event_started_at, m.started_at) ELSE m.started_at END'
const clean = (s: string) => s.trim().replace(/\s+/g, ' ')
const attendeeKey = (p: Person) => normalizedEmail(p.email) ? `email:${normalizedEmail(p.email)}` : `name:${key(p.name)}`
const sourceRank = { invited: 1, heard: 2, confirmed: 3 }
export function directoryDomain(raw: string): string {
  const domain = raw.trim().toLowerCase()
  if (domain.length > 253 || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}$/.test(domain)) throw new DirectoryError('invalid')
  if (!companyDomain({ email: `person@${domain}` })) throw new DirectoryError('personal-domain')
  return domain
}
export const directoryName = (raw: string) => {
  if (typeof raw !== 'string' || !clean(raw) || raw.length > 200 || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(raw)) throw new DirectoryError('invalid')
  return clean(raw)
}
const emailOf = (raw: string) => {
  const email = normalizedEmail(raw)
  if (!email || email.length > 254) throw new DirectoryError('invalid')
  return email
}

// Prefer the address saved on this meeting when a person has several affiliations.
export function attendeeCompanies(links: Map<string, string[]>, domains: Map<string, string>) {
  return ({ id, person }: { id: string; person: Person }) => {
    const ids = links.get(id) ?? []
    if (ids.length < 2) return ids
    const match = domains.get(companyDomain(person))
    return match && ids.includes(match) ? [match] : []
  }
}

/** Directory tables are separate from the email-keyed phone compatibility cache (`people`). */
export function migrateDirectory(db: DatabaseSync) {
  // ponytail: keyed on its own table, not user_version, since other builds have already used version 3 on real profiles.
  const existing = !!db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'directory_people'").get()
  db.exec('SAVEPOINT directory_migration')
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS directory_ignored (kind TEXT NOT NULL CHECK(kind IN ('email','name','domain')), value TEXT NOT NULL, PRIMARY KEY(kind, value))`)
    if (!existing) db.exec(`
      CREATE INDEX IF NOT EXISTS recording_speakers_meeting ON recording_speakers(meeting_id);
      CREATE TABLE companies (id TEXT PRIMARY KEY, name TEXT NOT NULL, picture TEXT, from_domain INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, merged_into TEXT REFERENCES companies(id));
      CREATE TABLE directory_people (id TEXT PRIMARY KEY, name TEXT NOT NULL, name_key TEXT NOT NULL, name_set INTEGER NOT NULL DEFAULT 0, is_me INTEGER NOT NULL DEFAULT 0,
        picture TEXT, company_id TEXT REFERENCES companies(id), company_set TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
        merged_into TEXT REFERENCES directory_people(id));
      CREATE INDEX directory_people_name ON directory_people(name_key) WHERE merged_into IS NULL;
      CREATE INDEX directory_people_company ON directory_people(company_id) WHERE merged_into IS NULL;
      CREATE TABLE person_emails (email TEXT PRIMARY KEY, person_id TEXT NOT NULL REFERENCES directory_people(id));
      CREATE INDEX person_emails_person ON person_emails(person_id);
      CREATE TABLE person_aliases (person_id TEXT NOT NULL REFERENCES directory_people(id), name TEXT NOT NULL, name_key TEXT NOT NULL,
        PRIMARY KEY(person_id, name_key));
      CREATE INDEX person_aliases_name ON person_aliases(name_key);
      CREATE TABLE company_domains (domain TEXT PRIMARY KEY, company_id TEXT NOT NULL REFERENCES companies(id));
      CREATE INDEX company_domains_company ON company_domains(company_id);
      CREATE TABLE meeting_people (meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE, attendee_key TEXT NOT NULL,
        person_id TEXT NOT NULL REFERENCES directory_people(id), source TEXT NOT NULL CHECK(source IN ('invited','heard','confirmed')),
        PRIMARY KEY(meeting_id, attendee_key, source));
      CREATE INDEX meeting_people_person ON meeting_people(person_id, meeting_id, source);
      CREATE TABLE directory_migration_counts (name_only_joins INTEGER NOT NULL, different_names INTEGER NOT NULL);
      INSERT INTO directory_migration_counts VALUES (0, 0);
    `)
    for (const table of ['directory_people', 'companies']) {
      if (!db.prepare(`PRAGMA table_info(${table})`).all().some(c => c.name === 'deleted_at')) db.exec(`ALTER TABLE ${table} ADD COLUMN deleted_at INTEGER`)
    }
    db.exec(`CREATE TABLE IF NOT EXISTS company_logo_cache (domain TEXT PRIMARY KEY REFERENCES company_domains(domain) ON DELETE CASCADE,
      png TEXT, checked_at INTEGER NOT NULL)`)
    const hadLinks = !!db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'person_other_companies'").get()
    // The first link stays in company_id for older profiles and clients.
    db.exec(`CREATE TABLE IF NOT EXISTS person_other_companies (
      person_id TEXT NOT NULL REFERENCES directory_people(id), company_id TEXT NOT NULL REFERENCES companies(id),
      PRIMARY KEY(person_id, company_id));
      CREATE INDEX IF NOT EXISTS other_company_people ON person_other_companies(company_id)`)
    const directory = new Directory(db)
    if (existing && !hadLinks) directory.backfillCompanies()
    // Stream one meeting at a time. Speaker reads use segments_meeting; no transcript text is loaded.
    if (!existing) for (const row of db.prepare('SELECT * FROM meetings ORDER BY started_at, id').iterate()) directory.ingestMeeting(row as Row, undefined, true)
    // Repair older independent speaker links once, without changing any saved meeting content.
    if (!db.prepare('PRAGMA table_info(directory_migration_counts)').all().some(c => c.name === 'attendee_sync')) {
      if (existing) for (const row of db.prepare('SELECT id, attendees FROM meetings').iterate()) directory.syncMeetingLinks(row)
      db.exec('ALTER TABLE directory_migration_counts ADD COLUMN attendee_sync INTEGER NOT NULL DEFAULT 1')
    }
    db.exec('RELEASE directory_migration')
  } catch (error) {
    db.exec('ROLLBACK TO directory_migration; RELEASE directory_migration')
    throw error
  }
}

type Membership = { id: string; ids: string[]; token: string | null }
type Undo = {
  operation: 'merge'
  token: string; expiresAt: number; kind: 'person' | 'company'; source: Row; target: Row
  emails: string[]; aliases: Row[]; addedAliases: string[]; links: Row[]; domains: string[]; targetDomains: string[]; members: Membership[]; assignment: string
}
type DeleteUndo = {
  operation: 'delete'; token: string; expiresAt: number; kind: 'person' | 'company'; record: Row
  emails: Row[]; aliases: Row[]; links: Row[]; domains: Row[]; members: Membership[]
  meetings: Array<{ id: string; before: string; after: string }>; ignored: Array<{ kind: string; value: string }>
}

/** Main-process identity rules. Both IPC and MCP call these mutations through directoryChanges. */
export class Directory {
  private statements = new Map<string, StatementSync>()
  private undo?: Undo | DeleteUndo
  onDomainsChanged?: () => void
  private ownerName = 'Me'
  constructor(readonly db: DatabaseSync) {}
  private sql(sql: string) {
    let statement = this.statements.get(sql)
    if (!statement) { statement = this.db.prepare(sql); this.statements.set(sql, statement) }
    return statement
  }
  private atomic<T>(fn: () => T): T {
    this.db.exec('SAVEPOINT directory_write')
    try { const value = fn(); this.db.exec('RELEASE directory_write'); return value }
    catch (error) { this.db.exec('ROLLBACK TO directory_write; RELEASE directory_write'); throw error }
  }
  private record(kind: 'person' | 'company', id: string): Row {
    const row = this.sql(`SELECT * FROM ${kind === 'person' ? 'directory_people' : 'companies'} WHERE id = ? AND merged_into IS NULL AND deleted_at IS NULL`).get(id)
    if (!row) throw new DirectoryError('missing')
    return row
  }
  private createPerson(name: string, at: number, isMe = false) {
    const id = randomUUID()
    this.sql('INSERT INTO directory_people (id, name, name_key, is_me, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, name, key(name), Number(isMe), at, at)
    return id
  }
  private self(name?: string, at = Date.now()): string {
    const row = this.sql('SELECT id FROM directory_people WHERE is_me = 1 AND merged_into IS NULL LIMIT 1').get()
    return row ? String(row.id) : this.createPerson(name || this.ownerName, at, true)
  }
  setSelfName(name: string) {
    if (name.trim()) this.ownerName = name.trim()
    const row = this.sql('SELECT id, name FROM directory_people WHERE is_me = 1 AND merged_into IS NULL LIMIT 1').get()
    if (row && row.name === 'Me' && name.trim()) this.renamePerson(String(row.id), name)
  }
  /** Ambiguous aliases or display names never identify someone. Emails always take precedence. */
  resolve(p: Person): string | null {
    const email = normalizedEmail(p.email) ?? normalizedEmail(p.name)
    if (email) {
      const owner = String(this.sql('SELECT person_id FROM person_emails WHERE email = ?').get(email)?.person_id ?? '') || null
      if (owner || normalizedEmail(p.email)) return owner
    }
    const name = key(p.name)
    const rows = this.sql(`SELECT id FROM directory_people WHERE name_key = ? AND merged_into IS NULL AND deleted_at IS NULL
      UNION SELECT a.person_id AS id FROM person_aliases a JOIN directory_people p ON p.id = a.person_id WHERE a.name_key = ? AND p.merged_into IS NULL AND p.deleted_at IS NULL LIMIT 2`).all(name, name)
    return rows.length === 1 ? String(rows[0].id) : null
  }
  // Older filters have no ID. A distinct name-only record can coexist with several namesakes.
  searchPersonId(person: Person & { personId?: string }) {
    if (person.personId) return this.canonical('person', person.personId)
    const id = this.resolve(person)
    if (id || person.email) return id
    const bare = this.sql(`SELECT id FROM directory_people p WHERE name_key = ? AND merged_into IS NULL AND deleted_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM person_emails WHERE person_id = p.id) LIMIT 2`).all(key(person.name))
    return bare.length === 1 ? String(bare[0].id) : null
  }
  attendeeId(meetingId: string, p: Person): string | null {
    const email = normalizedEmail(p.email) ?? normalizedEmail(p.name)
    const owner = email && this.resolve({ name: '', email })
    if (owner) return owner
    const historical = this.sql('SELECT person_id FROM meeting_people WHERE meeting_id = ? AND attendee_key = ? LIMIT 1').get(meetingId, attendeeKey(p))
    return (historical && this.canonical('person', String(historical.person_id))) || this.resolve(p)
  }
  /** Saved attendees are membership; directory links only preserve identity and evidence for those entries. */
  meetingAttendees(row: Row, emailOwners?: ReadonlyMap<string, string>, filter = this.attendeeFilter()) {
    return filter(JSON.parse(String(row.attendees)) as Person[]).flatMap(person => {
      const owner = emailOwners?.get(normalizedEmail(person.email) ?? normalizedEmail(person.name) ?? '')
      const id = !isRoom(person) && (owner ?? this.attendeeId(String(row.id), person))
      return id ? [{ person, id }] : []
    })
  }
  private attendance() {
    const evidence = new Map<string, AttendanceSource>()
    for (const link of this.sql('SELECT meeting_id, person_id, source FROM meeting_people').iterate()) {
      const id = `${link.meeting_id}:${link.person_id}`, source = link.source as AttendanceSource
      if (sourceRank[source] > sourceRank[evidence.get(id) ?? 'invited']) evidence.set(id, source)
    }
    return this.sql(`SELECT m.id, m.attendees, m.trashed_at, ${metTime} AS at FROM meetings m ORDER BY at DESC, m.id DESC`).all().map(row => ({
      id: String(row.id), before: String(row.attendees), at: Number(row.at), trashed: row.trashed_at != null,
      people: this.meetingAttendees(row).map(p => ({ ...p, source: evidence.get(`${row.id}:${p.id}`) ?? 'invited' })),
    }))
  }
  /** Keep every evidence source on a saved attendee key, never on a removed speaker-only key. */
  syncMeetingLinks(row: Row) {
    const id = String(row.id), attendees = this.meetingAttendees(row)
    const links = this.sql('SELECT attendee_key, person_id, source FROM meeting_people WHERE meeting_id = ?').all(id)
    for (const attendee of attendees) for (const link of links) {
      if (link.person_id === attendee.id || link.attendee_key === attendeeKey(attendee.person)) this.link(id, attendee.person, attendee.id, link.source as AttendanceSource)
    }
    const keys = JSON.stringify(attendees.map(a => attendeeKey(a.person)))
    this.sql('DELETE FROM meeting_people WHERE meeting_id = ? AND attendee_key NOT IN (SELECT value FROM json_each(?))').run(id, keys)
  }
  displayNames(meetingId: string, people: Person[]): Array<string | undefined> {
    if (!people.length) return []
    const names = new Map(this.sql(`SELECT l.attendee_key, p.name FROM meeting_people l
      JOIN directory_people p ON p.id = l.person_id WHERE l.meeting_id = ? AND p.name_set = 1`).all(meetingId)
      .map(row => [String(row.attendee_key), String(row.name)]))
    return people.map(p => names.get(attendeeKey(p)))
  }
  attendeeSources(meetingId: string, people: Person[]): Array<AttendanceSource | null> {
    const rows = this.sql(`SELECT person_id, MAX(CASE source WHEN 'confirmed' THEN 3 WHEN 'heard' THEN 2 ELSE 1 END) AS rank
      FROM meeting_people WHERE meeting_id = ? GROUP BY person_id`).all(meetingId)
    const sources = new Map(rows.map(r => [String(r.person_id), (['invited', 'heard', 'confirmed'] as const)[Number(r.rank) - 1]]))
    return people.map(p => sources.get(this.attendeeId(meetingId, p) ?? '') ?? null)
  }
  private alias(id: string, name: string) {
    if (clean(name)) this.sql('INSERT OR IGNORE INTO person_aliases(person_id, name, name_key) VALUES (?, ?, ?)').run(id, clean(name), key(name))
  }
  backfillCompanies(personId?: string) {
    // Existing manual assignments and explicit removals win on upgrade.
    const rows = this.sql(`SELECT p.id, e.email, p.created_at FROM directory_people p JOIN person_emails e ON e.person_id = p.id
      WHERE p.merged_into IS NULL AND p.deleted_at IS NULL AND p.company_set IS NULL
      AND (p.company_id IS NULL OR EXISTS (SELECT 1 FROM person_emails other WHERE other.person_id = p.id AND other.email <> e.email))
      ${personId ? 'AND p.id = ?' : ''} ORDER BY e.rowid`).all(...personId ? [personId] : [])
    for (const row of rows) this.inferCompany(String(row.id), String(row.email), Number(row.created_at))
  }
  private inferCompany(id: string, email: string, at: number) {
    const raw = companyDomain({ email })
    if (!raw) return
    let domain: string
    try { domain = directoryDomain(raw) } catch { return }
    let companyId = this.sql('SELECT company_id FROM company_domains WHERE domain = ?').get(domain)?.company_id as string | undefined
    if (!companyId) {
      if (this.sql("SELECT 1 FROM directory_ignored WHERE kind = 'domain' AND value = ?").get(domain)) return
      companyId = this.newCompany(domain.split('.')[0].replace(/_+/g, ' ').replace(/\b\w/g, c => c.toUpperCase()), at, true)
      this.sql('INSERT INTO company_domains(domain, company_id) VALUES (?, ?)').run(domain, companyId)
      this.onDomainsChanged?.()
    }
    const { ids, token } = this.membership(this.record('person', id))
    if (!ids.includes(companyId)) this.writeMembership(id, [...ids, companyId], token ? randomUUID() : null)
  }
  private identify(p: Person, own: Set<string>, at: number): string {
    const email = normalizedEmail(p.email)
    let id = this.resolve(p)
    if (email && own.has(email)) {
      // Known owner addresses share one record. This only runs when a new address is observed.
      if (!id) id = this.self(p.name && p.name !== email ? p.name : undefined, at)
      this.sql('UPDATE directory_people SET is_me = 1 WHERE id = ?').run(id)
    }
    if (!id) id = this.createPerson(clean(p.name) || (email ? resolvedPersonName(email, null, []) : 'Me'), at)
    if (email) {
      const added = this.sql('INSERT OR IGNORE INTO person_emails(email, person_id) VALUES (?, ?)').run(email, id)
      if (added.changes) this.inferCompany(id, email, at)
    }
    return id
  }
  private link(meetingId: string, p: Person, id: string, source: AttendanceSource) {
    this.sql(`INSERT INTO meeting_people(meeting_id, attendee_key, person_id, source) VALUES (?, ?, ?, ?)
      ON CONFLICT(meeting_id, attendee_key, source) DO UPDATE SET person_id = excluded.person_id WHERE person_id <> excluded.person_id`).run(meetingId, attendeeKey(p), id, source)
  }
  /** Reads legacy name overrides without consulting this directory while it is being migrated. */
  private legacy(p: Person, rows?: Map<string, Row>): Person {
    const email = normalizedEmail(p.email)
    if (!email) return p
    const old = rows ? rows.get(email) : this.sql('SELECT display_name, seen_names FROM people WHERE email = ?').get(email)
    return { email, name: resolvedPersonName(email, old?.display_name as string | null, [...(old ? JSON.parse(String(old.seen_names)) : []), p.name]) }
  }
  /** The same persistent exclusions apply to saved attendees and every automatic identity source. */
  filterAttendees(people: Person[]): Person[] {
    return this.attendeeFilter()(people)
  }
  attendeeFilter() {
    const ignored = this.sql("SELECT kind, value FROM directory_ignored WHERE kind <> 'domain'").all()
    if (!ignored.length) return (people: Person[]) => people
    const emails = new Set(ignored.filter(r => r.kind === 'email').map(r => String(r.value)))
    const names = new Set(ignored.filter(r => r.kind === 'name').map(r => String(r.value)))
    return (people: Person[]) => people.filter(p => {
      // Call apps sometimes put an address in the display-name field only.
      const email = normalizedEmail(p.email) ?? normalizedEmail(p.name)
      if (!emails.has(email ?? '') && !names.has(key(p.name))) return true
      // Never suppress the owner, or let an ignored name override another known email owner.
      const known = email && this.sql('SELECT p.is_me FROM person_emails e JOIN directory_people p ON p.id = e.person_id WHERE e.email = ? AND p.deleted_at IS NULL').get(email)
      if (known && (known.is_me || !emails.has(email!))) return true
      if (email && this.sql('SELECT 1 FROM own_emails WHERE email = ?').get(email)) return true
      return false
    })
  }
  ingestMeeting(row: Row, force?: AttendanceSource, migrating = false) {
    this.atomic(() => {
      const id = String(row.id), at = Number(row.started_at)
      const saved = JSON.parse(String(row.attendees)) as Person[], allowed = this.filterAttendees(saved)
      if (allowed.length !== saved.length) this.sql('UPDATE meetings SET attendees = ? WHERE id = ?').run(JSON.stringify(allowed), id)
      const raw = allowed.filter(p => !isRoom(p) && (p.name.trim() || normalizedEmail(p.email)))
      const own = new Set(this.sql('SELECT email FROM own_emails').all().map(r => String(r.email)))
      const ownEmail = row.event_id ? normalizedEmail(row.own_email) : matchingOwnEmail(raw, [...own])
      if (ownEmail) own.add(ownEmail)
      const emails = JSON.stringify([...new Set(raw.map(p => normalizedEmail(p.email)).filter(Boolean))])
      const legacyRows = new Map(this.sql('SELECT email, display_name, seen_names FROM people WHERE email IN (SELECT value FROM json_each(?))').all(emails).map(row => [String(row.email), row]))
      const emailRows = this.sql(`SELECT e.email, p.id, p.name, p.name_set FROM person_emails e JOIN directory_people p ON p.id = e.person_id
        WHERE e.email IN (SELECT value FROM json_each(?))`).all(emails)
      const emailIds = new Map(emailRows.map(row => [String(row.email), String(row.id)]))
      const people = this.filterAttendees(raw.map(p => this.legacy(p, legacyRows)))
      const merged = people.some(p => !p.email) ? mergeNamedPeople(people, p => own.has(p.email!) || legacyRows.get(p.email!)?.display_name != null) : people
      const joins = new Map<string, Person>()
      for (const p of people.filter(p => !p.email)) {
        if (!merged.includes(p)) {
          const into = merged.find(m => m.email && m.name === p.name)
          if (into) joins.set(attendeeKey(p), into)
        }
      }
      // Existing historical links survive later alias/email removals; only future observations use the new rules.
      const previousLinks = this.sql(`SELECT l.attendee_key, l.person_id, l.source, p.id, p.name, p.name_set FROM meeting_people l
        JOIN directory_people p ON p.id = l.person_id WHERE l.meeting_id = ?`).all(id)
      const previousIds = new Map(previousLinks.map(link => [String(link.attendee_key), String(link.person_id)]))
      const records = new Map([...emailRows, ...previousLinks].map(row => [String(row.id), row]))
      const ids = new Map<string, string>()
      const links: Array<[string, string, AttendanceSource]> = []
      for (const p of [...people].sort((a, b) => Number(!!b.email) - Number(!!a.email))) {
        const joined = joins.get(attendeeKey(p)), identity = joined ?? p
        let personId = (normalizedEmail(p.email) ? emailIds.get(p.email!) : undefined) ?? previousIds.get(attendeeKey(p)) ?? this.resolve(p)
        if (joined) personId = ids.get(attendeeKey(joined)) ?? this.resolve(joined)
        personId ??= this.identify(identity, own, at)
        ids.set(attendeeKey(p), personId)
        if (p.email) {
          const known = records.get(personId) ?? this.record('person', personId)
          records.set(personId, known)
          if (!known.name_set) {
            const name = resolvedPersonName(p.email, null, [known.name, identity.name])
            if (name !== known.name) {
              this.sql('UPDATE directory_people SET name = ?, name_key = ? WHERE id = ?').run(name, key(name), personId)
              known.name = name
            }
          }
        }
        if (joined) {
          const known = records.get(personId) ?? this.record('person', personId), before = String(known.name)
          records.set(personId, known)
          this.alias(personId, p.name)
          if (!known.name_set) {
            this.sql('UPDATE directory_people SET name = ?, name_key = ? WHERE id = ?').run(p.name, key(p.name), personId)
            known.name = p.name
          }
          if (migrating) this.sql('UPDATE directory_migration_counts SET name_only_joins = name_only_joins + 1, different_names = different_names + ?').run(Number(key(before) !== key(p.name)))
        }
        if (p.email && own.has(p.email)) this.sql('UPDATE directory_people SET is_me = 1 WHERE id = ?').run(personId)
        // Imported meetings were recorded elsewhere; their guest list is the best record of who was there.
        const source = force ?? (joined ? 'heard' : row.event_id && row.source !== 'import' ? 'invited' : 'confirmed')
        links.push([attendeeKey(p), personId, source])
      }
      if (links.length) this.sql(`INSERT OR IGNORE INTO meeting_people(meeting_id, attendee_key, person_id, source)
        SELECT ?, json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]') FROM json_each(?)`).run(id, JSON.stringify(links))
      this.syncMeetingLinks({ ...row, attendees: JSON.stringify(allowed) })
      this.observeSpeakers(id, this.sql('SELECT DISTINCT track, speaker FROM segments WHERE meeting_id = ? AND hidden = 0').all(id), at)
      for (const sampleRow of this.sql('SELECT samples FROM recording_speakers WHERE meeting_id = ?').iterate(id)) {
        try {
          const samples = JSON.parse(String(sampleRow.samples)) as Array<{ participants?: string[]; me?: string; ok?: boolean }>
          const names = new Set(samples.filter(s => s.ok !== false).flatMap(s => s.participants ?? []).filter(n => typeof n === 'string'))
          const selfNames = new Set(samples.flatMap(s => s.me ? [norm(s.me)] : []))
          this.observeSpeakers(id, [...names].map(name => selfNames.has(norm(name)) ? { track: 'me', speaker: 'me' } : { track: 'them', speaker: name }), at)
        } catch { /* An old damaged call timeline is not evidence. */ }
      }
    })
  }
  observeSpeakers(meetingId: string, speakers: Array<{ track?: unknown; speaker?: unknown; hidden?: unknown }>, at = Date.now()) {
    const row = this.sql('SELECT id, attendees, own_email FROM meetings WHERE id = ?').get(meetingId)
    if (!row) return
    const attendees = this.meetingAttendees(row)
    const seen = new Set<string>()
    for (const s of speakers) {
      if (s.hidden) continue
      const name = speakerName(s.speaker)
      const mine = s.track === 'me' && (!name || name === 'me')
      if (!mine && (!name || name === 'me' || s.speaker === AUDIO_SPEAKER || /^(?:speaker[ _-]*[a-z0-9]+|them|unknown)$/i.test(name))) continue
      const p: Person = { name: mine ? 'me' : name!, email: null }
      if (!mine && (isRoom(p) || !this.filterAttendees([p]).length)) continue
      if (seen.has(p.name)) continue
      seen.add(p.name)
      let personId = mine ? this.self(undefined, at) : this.resolve(p)
      if (!personId) {
        // A named speaker may be the name-only half of an invitation, using the same conservative match as attendees.
        const guests = this.filterAttendees(attendees.map(a => this.legacy(a.person)))
        const merged = mergeNamedPeople([...guests, p], a => a.email === row.own_email || !!this.sql('SELECT 1 FROM people WHERE email = ? AND display_name IS NOT NULL').get(a.email!))
        const sameNames = guests.filter(a => a.email && norm(a.name) === norm(p.name))
        const match = sameNames.length === 1 ? sameNames[0] : merged.find(a => a.email && a.name === p.name)
        personId = match ? this.attendeeId(meetingId, match) : null
        if (personId && match) {
          this.alias(personId, p.name)
          const known = this.record('person', personId)
          if (!known.name_set && match.email) {
            const name = resolvedPersonName(match.email, null, [known.name, p.name])
            this.sql('UPDATE directory_people SET name = ?, name_key = ? WHERE id = ?').run(name, key(name), personId)
          }
        }
      }
      for (const attendee of attendees) if (attendee.id === personId) this.link(meetingId, attendee.person, personId, 'heard')
    }
  }
  observeCallSamples(meetingId: string, samples: CallSample[]) {
    const names = new Set(samples.filter(s => s.ok !== false).flatMap(s => s.participants))
    const own = new Set(samples.flatMap(s => s.me ? [norm(s.me)] : []))
    this.observeSpeakers(meetingId, [...names].map(name => own.has(norm(name)) ? { track: 'me', speaker: 'me' } : { track: 'them', speaker: name }))
  }
  observeAttendees(meetingId: string, people: Person[], source: AttendanceSource) {
    const row = this.sql('SELECT * FROM meetings WHERE id = ?').get(meetingId)
    if (!row) return
    // Use all invitees as matching candidates, but promote only the explicitly observed attendees.
    this.atomic(() => {
      const attendees = this.meetingAttendees(row)
      for (const p of this.filterAttendees(people)) {
        const id = this.attendeeId(meetingId, p)
        if (id) { for (const attendee of attendees) if (attendee.id === id) this.link(meetingId, attendee.person, id, source) }
        else this.observeSpeakers(meetingId, [{ track: 'them', speaker: p.name }], Number(row.started_at))
      }
    })
  }
  profileRows(fields: 'p.*' | 'p.id, p.name, p.company_id') {
    return this.sql(`SELECT ${fields}, (p.is_me OR p.name_set OR p.picture IS NOT NULL OR (p.company_id IS NOT NULL AND p.company_set IS NOT NULL)
      OR EXISTS (SELECT 1 FROM person_emails e WHERE e.person_id = p.id)
      OR EXISTS (SELECT 1 FROM person_aliases a WHERE a.person_id = p.id AND a.name_key <> p.name_key)) AS retained
      FROM directory_people p WHERE p.merged_into IS NULL AND p.deleted_at IS NULL ORDER BY p.name_key, p.id`).all()
  }
  private personRows(attendance = this.attendance()) {
    const counts = new Map<string, { meeting_count: number; last_met: number | null }>()
    for (const meeting of attendance) {
      if (meeting.trashed) continue
      for (const id of new Set(meeting.people.map(p => p.id))) {
        const count = counts.get(id) ?? { meeting_count: 0, last_met: null }
        count.meeting_count++
        if (meeting.people.some(p => p.id === id && p.source !== 'invited')) count.last_met = Math.max(count.last_met ?? -Infinity, meeting.at)
        counts.set(id, count)
      }
    }
    return this.profileRows('p.*').map(r => {
      const count = counts.get(String(r.id)) ?? { meeting_count: 0, last_met: null }
      return { ...r, ...count, listed: !!r.retained || count.meeting_count > 0 } as Row
    }).sort((a, b) => Number(b.is_me) - Number(a.is_me) || (b.last_met ?? -Infinity) - (a.last_met ?? -Infinity))
  }
  // Read all links together so the directory and search don't make a query per person.
  companyLinks() {
    const links = new Map<string, string[]>()
    for (const row of this.sql(`SELECT id, company_id FROM directory_people
      WHERE company_id IS NOT NULL AND merged_into IS NULL AND deleted_at IS NULL`).iterate()) {
      links.set(String(row.id), [String(row.company_id)])
    }
    for (const row of this.sql('SELECT * FROM person_other_companies ORDER BY rowid').iterate()) {
      links.get(String(row.person_id))?.push(String(row.company_id))
    }
    return links
  }
  private membership(row: Row): Membership {
    const ids: string[] = row.company_id ? [row.company_id] : []
    for (const other of this.sql('SELECT company_id FROM person_other_companies WHERE person_id = ? ORDER BY rowid').iterate(row.id)) ids.push(String(other.company_id))
    return { id: row.id, ids, token: row.company_set }
  }
  private members(company: string) {
    return this.sql(`SELECT id, company_id, company_set FROM directory_people WHERE merged_into IS NULL AND deleted_at IS NULL
      AND (company_id = ? OR id IN (SELECT person_id FROM person_other_companies WHERE company_id = ?))`).all(company, company).map(row => this.membership(row))
  }
  private writeMembership(id: string, ids: string[], token: string | null) {
    const [first, ...others] = new Set(ids)
    this.sql('UPDATE directory_people SET company_id = ?, company_set = ? WHERE id = ?').run(first ?? null, token, id)
    this.sql('DELETE FROM person_other_companies WHERE person_id = ?').run(id)
    for (const company of others) this.sql('INSERT INTO person_other_companies(person_id, company_id) VALUES (?, ?)').run(id, company)
  }
  people(includeUnlisted = false): DirectoryPerson[] {
    const links = this.companyLinks()
    const emails = new Map<string, string[]>(), aliases = new Map<string, string[]>()
    for (const r of this.sql('SELECT * FROM person_emails ORDER BY email').all()) { const id = String(r.person_id); emails.set(id, [...emails.get(id) ?? [], String(r.email)]) }
    for (const r of this.sql('SELECT * FROM person_aliases ORDER BY name_key').all()) { const id = String(r.person_id); aliases.set(id, [...aliases.get(id) ?? [], String(r.name)]) }
    return this.personRows().filter(r => includeUnlisted || r.listed || r.is_me).map(r => ({
      id: String(r.id), name: String(r.name), isMe: !!r.is_me, picture: r.picture as string | null, companyId: r.company_id as string | null, companyIds: links.get(String(r.id)) ?? [],
      emails: emails.get(String(r.id)) ?? [], aliases: aliases.get(String(r.id)) ?? [], meetingCount: Number(r.meeting_count), lastMet: r.last_met == null ? null : Number(r.last_met),
      listed: !!r.listed || !!r.is_me, createdAt: Number(r.created_at), updatedAt: Number(r.updated_at),
    }))
  }
  companies(): DirectoryCompany[] {
    const domains = new Map<string, string[]>(), owners = new Map<string, string>()
    for (const r of this.sql('SELECT * FROM company_domains ORDER BY rowid').all()) {
      const id = String(r.company_id)
      domains.set(id, [...domains.get(id) ?? [], String(r.domain)])
      owners.set(String(r.domain), id)
    }
    const attendance = this.attendance(), people = this.personRows(attendance)
    const memberships = this.companyLinks(), companiesFor = attendeeCompanies(memberships, owners)
    const sizes = new Map<string, number>()
    for (const person of people) if (person.listed) for (const id of memberships.get(person.id) ?? []) sizes.set(id, (sizes.get(id) ?? 0) + 1)
    const counts = new Map<string, { meetings: Set<string>; lastMet: number | null }>()
    for (const meeting of attendance) if (!meeting.trashed) for (const person of meeting.people) {
      for (const company of companiesFor(person)) {
        const count = counts.get(company) ?? { meetings: new Set<string>(), lastMet: null }
        count.meetings.add(meeting.id)
        if (person.source !== 'invited') count.lastMet = Math.max(count.lastMet ?? -Infinity, meeting.at)
        counts.set(company, count)
      }
    }
    return this.sql('SELECT * FROM companies WHERE merged_into IS NULL AND deleted_at IS NULL ORDER BY name COLLATE NOCASE, id').all().map(r => ({
        id: String(r.id), name: String(r.name), picture: isCompanyLogo(r.picture) ? r.picture : null, fromDomain: !!r.from_domain, domains: domains.get(String(r.id)) ?? [],
        peopleCount: sizes.get(String(r.id)) ?? 0, meetingCount: counts.get(String(r.id))?.meetings.size ?? 0,
        lastMet: counts.get(String(r.id))?.lastMet ?? null, createdAt: Number(r.created_at), updatedAt: Number(r.updated_at),
      }))
  }
  canonical(kind: 'person' | 'company', id: string): string | null {
    const seen = new Set<string>()
    while (!seen.has(id)) {
      seen.add(id)
      const row = this.sql(`SELECT deleted_at, merged_into FROM ${kind === 'person' ? 'directory_people' : 'companies'} WHERE id = ?`).get(id)
      if (!row || row.deleted_at != null) return null
      if (!row.merged_into) return id
      id = String(row.merged_into)
    }
    return null
  }
  person(id: string) { const target = this.canonical('person', id); return this.people(true).find(p => p.id === target) }
  company(id: string) { const target = this.canonical('company', id); return this.companies().find(c => c.id === target) }
  meetingIds(kind: 'person' | 'company', id: string, includeTrash = false): string[] {
    const target = this.canonical(kind, id)
    if (!target) throw new DirectoryError('missing')
    const companiesFor = kind === 'company' ? attendeeCompanies(this.companyLinks(), new Map(
      this.sql('SELECT * FROM company_domains').all().map(r => [String(r.domain), String(r.company_id)]))) : null
    return this.attendance().filter(m => (includeTrash || !m.trashed) && m.people.some(p =>
      companiesFor ? companiesFor(p).includes(target) : p.id === target)).map(m => m.id)
  }
  private touch(kind: 'person' | 'company', id: string) { this.sql(`UPDATE ${kind === 'person' ? 'directory_people' : 'companies'} SET updated_at = ? WHERE id = ?`).run(Date.now(), id) }
  renamePerson(id: string, raw: string) {
    this.record('person', id); const name = directoryName(raw)
    this.sql('UPDATE directory_people SET name = ?, name_key = ?, name_set = 1, updated_at = ? WHERE id = ?').run(name, key(name), Date.now(), id)
  }
  addEmail(id: string, raw: string) {
    this.record('person', id); const email = emailOf(raw)
    const owner = this.sql('SELECT person_id FROM person_emails WHERE email = ?').get(email)
    if (owner && owner.person_id !== id) throw new DirectoryError('email-taken')
    if (owner) return
    if (Number(this.sql('SELECT COUNT(*) AS n FROM person_emails WHERE person_id = ?').get(id)!.n) >= 200) throw new DirectoryError('limit')
    this.atomic(() => {
      this.sql('INSERT INTO person_emails(email, person_id) VALUES (?, ?)').run(email, id)
      this.inferCompany(id, email, Date.now())
      this.touch('person', id)
    })
  }
  removeEmail(id: string, raw: string) {
    const person = this.record('person', id), email = emailOf(raw)
    this.atomic(() => {
      if (!this.sql('DELETE FROM person_emails WHERE person_id = ? AND email = ?').run(id, email).changes) return
      const company = this.sql('SELECT company_id FROM company_domains WHERE domain = ?').get(companyDomain({ email }))?.company_id
      if (company && !this.sql(`SELECT 1 FROM person_emails e JOIN company_domains d ON d.domain = substr(e.email, instr(e.email, '@') + 1)
        WHERE e.person_id = ? AND d.company_id = ?`).get(id, company)) {
        const { ids } = this.membership(person)
        if (ids.includes(String(company))) this.writeMembership(id, ids.filter(c => c !== company), randomUUID())
      }
      this.touch('person', id)
    })
  }
  addAlias(id: string, raw: string) {
    this.record('person', id); const name = directoryName(raw)
    if (this.sql('SELECT 1 FROM person_aliases WHERE person_id = ? AND name_key = ?').get(id, key(name))) return
    if (Number(this.sql('SELECT COUNT(*) AS n FROM person_aliases WHERE person_id = ?').get(id)!.n) >= 200) throw new DirectoryError('limit')
    this.alias(id, name); this.touch('person', id)
  }
  removeAlias(id: string, raw: string) { this.record('person', id); this.sql('DELETE FROM person_aliases WHERE person_id = ? AND name_key = ?').run(id, key(directoryName(raw))); this.touch('person', id) }
  private newCompany(name: string, at: number, fromDomain = false) {
    const id = randomUUID()
    this.sql('INSERT INTO companies(id, name, from_domain, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(id, name, Number(fromDomain), at, at)
    return id
  }
  createCompany(raw: string) { return this.newCompany(directoryName(raw), Date.now()) }
  renameCompany(id: string, raw: string) { this.record('company', id); this.sql('UPDATE companies SET name = ?, updated_at = ? WHERE id = ?').run(directoryName(raw), Date.now(), id) }
  setCompany(id: string, companyId: string | null, name?: string) {
    return this.atomic(() => {
      const { ids } = this.membership(this.record('person', id))
      if (name !== undefined) companyId = this.createCompany(name)
      if (companyId) this.record('company', companyId)
      this.writeMembership(id, companyId ? [companyId, ...ids.slice(1)] : [], randomUUID())
      this.touch('person', id)
      return companyId
    })
  }
  // Read the stored choice before decoding. A later removal must win even if both avatars show an initial.
  companyLogoChoice(id: string) {
    return this.sql('SELECT picture FROM companies WHERE id = ? AND merged_into IS NULL AND deleted_at IS NULL').get(id)?.picture
  }
  setCompanyLogo(id: string, picture: string | null) {
    this.record('company', id)
    if (picture !== null && !isCompanyLogo(picture)) throw new DirectoryError('invalid')
    // NULL follows the website. An explicit clear keeps the initial through future refreshes.
    this.atomic(() => {
      this.sql('DELETE FROM company_logo_cache WHERE domain IN (SELECT domain FROM company_domains WHERE company_id = ?)').run(id)
      this.sql('UPDATE companies SET picture = ?, updated_at = ? WHERE id = ?').run(picture ?? '', Date.now(), id)
    })
  }
  addDomain(id: string, raw: string) {
    this.record('company', id); const domain = directoryDomain(raw)
    const owner = this.sql('SELECT company_id FROM company_domains WHERE domain = ?').get(domain)
    if (owner && owner.company_id !== id) throw new DirectoryError('domain-taken')
    if (owner) return
    if (Number(this.sql('SELECT COUNT(*) AS n FROM company_domains WHERE company_id = ?').get(id)!.n) >= 200) throw new DirectoryError('limit')
    this.sql('INSERT INTO company_domains(domain, company_id) VALUES (?, ?)').run(domain, id); this.touch('company', id)
    this.onDomainsChanged?.()
  }
  removeDomain(id: string, raw: string) {
    const company = this.record('company', id), domain = directoryDomain(raw)
    const domains = this.sql('SELECT domain FROM company_domains WHERE company_id = ?').all(id)
    if (company.from_domain && domains.length === 1 && domains[0].domain === domain) throw new DirectoryError('last-domain')
    this.sql('DELETE FROM company_domains WHERE company_id = ? AND domain = ?').run(id, domain); this.touch('company', id)
    this.onDomainsChanged?.()
  }
  private deletion(kind: 'person' | 'company', id: string) {
    const record = this.record(kind, id)
    if (kind === 'person' && record.is_me) throw new DirectoryError('self')
    const undo: DeleteUndo = { operation: 'delete', kind, record: { ...record }, token: '', expiresAt: 0,
      emails: [], aliases: [], links: [], domains: [], members: [], meetings: [], ignored: [] }
    const ignored: Array<{ kind: string; value: string }> = []
    if (kind === 'person') {
      undo.emails = this.sql('SELECT * FROM person_emails WHERE person_id = ?').all(id)
      undo.aliases = this.sql('SELECT * FROM person_aliases WHERE person_id = ?').all(id)
      undo.links = this.sql('SELECT * FROM meeting_people WHERE person_id = ?').all(id)
      const emails = new Set(undo.emails.map(r => String(r.email)))
      const names = new Set([key(record.name), ...undo.aliases.map(r => String(r.name_key))])
      for (const row of undo.links) {
        const identity = String(row.attendee_key)
        if (identity.startsWith('email:')) emails.add(identity.slice(6))
        else if (identity.startsWith('name:')) names.add(identity.slice(5))
      }
      for (const meeting of this.attendance()) {
        const removed = meeting.people.filter(p => p.id === id).map(p => p.person)
        if (!removed.length) continue
        const keys = new Set(removed.map(attendeeKey))
        const kept = (JSON.parse(meeting.before) as Person[]).filter(p => !keys.has(attendeeKey(p)))
        undo.meetings.push({ id: meeting.id, before: meeting.before, after: JSON.stringify(kept) })
        // Keep original spellings as exclusions even after a directory rename.
        for (const p of removed) {
          const email = normalizedEmail(p.email)
          if (email) ignored.push({ kind: 'email', value: email })
          if (key(p.name)) ignored.push({ kind: 'name', value: key(p.name) })
        }
      }
      for (const value of emails) ignored.push({ kind: 'email', value })
      for (const value of names) if (value) ignored.push({ kind: 'name', value })
    } else {
      undo.domains = this.sql('SELECT * FROM company_domains WHERE company_id = ? ORDER BY rowid').all(id)
      undo.members = this.members(id)
      for (const row of undo.domains) ignored.push({ kind: 'domain', value: String(row.domain) })
    }
    const preview: DeletePreview = { kind, id, name: String(record.name), emails: undo.emails.map(r => String(r.email)),
      aliases: undo.aliases.map(r => String(r.name)), domains: undo.domains.map(r => String(r.domain)),
      people: kind === 'company' ? undo.members.map(p => p.id) : [],
      meetings: undo.meetings.map(m => m.id), linkedMeetings: kind === 'person' ? undo.meetings.map(m => m.id) : this.meetingIds(kind, id) }
    return { preview, undo, ignored }
  }
  previewDelete(kind: 'person' | 'company', id: string): DeletePreview { return this.deletion(kind, id).preview }
  delete(kind: 'person' | 'company', id: string) {
    const result = this.atomic(() => {
      const { preview, undo, ignored } = this.deletion(kind, id)
      undo.token = randomUUID(); undo.expiresAt = Date.now() + 8000
      for (const entry of ignored) {
        if (this.sql('INSERT OR IGNORE INTO directory_ignored(kind, value) VALUES (?, ?)').run(entry.kind, entry.value).changes) undo.ignored.push(entry)
      }
      if (kind === 'person') {
        for (const m of undo.meetings) this.sql('UPDATE meetings SET attendees = ? WHERE id = ?').run(m.after, m.id)
        this.sql('DELETE FROM meeting_people WHERE person_id = ?').run(id)
        this.sql('DELETE FROM person_emails WHERE person_id = ?').run(id)
        this.sql('DELETE FROM person_aliases WHERE person_id = ?').run(id)
      } else {
        this.sql('DELETE FROM company_domains WHERE company_id = ?').run(id)
        for (const member of undo.members) this.writeMembership(member.id, member.ids.filter(c => c !== id), undo.token)
      }
      // Retain a tombstone so redirects and backups cannot accidentally resurrect this ID.
      this.sql(`UPDATE ${kind === 'person' ? 'directory_people' : 'companies'} SET deleted_at = ? WHERE id = ?`).run(Date.now(), id)
      return { preview, undo }
    })
    this.undo = result.undo
    return { id, preview: result.preview, undo: { token: result.undo.token, expiresAt: result.undo.expiresAt } }
  }
  private restoreDeleted(u: DeleteUndo) {
    this.atomic(() => {
      const id = String(u.record.id)
      // Refuse atomically if Undo would take an identity or overwrite a subsequent attendee edit.
      for (const row of u.emails) if (this.sql('SELECT 1 FROM person_emails WHERE email = ?').get(row.email)) throw new DirectoryError('conflict')
      for (const row of u.domains) if (this.sql('SELECT 1 FROM company_domains WHERE domain = ?').get(row.domain)) throw new DirectoryError('conflict')
      for (const m of u.meetings) if (this.sql('SELECT attendees FROM meetings WHERE id = ?').get(m.id)?.attendees !== m.after) throw new DirectoryError('conflict')
      for (const member of u.members) {
        const current = this.sql('SELECT company_id, company_set FROM directory_people WHERE id = ?').get(member.id)
        if (current?.company_set !== u.token) throw new DirectoryError('conflict')
      }
      this.sql(`UPDATE ${u.kind === 'person' ? 'directory_people' : 'companies'} SET deleted_at = NULL WHERE id = ?`).run(id)
      for (const row of u.emails) this.sql('INSERT INTO person_emails(email, person_id) VALUES (?, ?)').run(row.email, id)
      for (const row of u.aliases) this.sql('INSERT INTO person_aliases(person_id, name, name_key) VALUES (?, ?, ?)').run(id, row.name, row.name_key)
      for (const row of u.links) this.sql('INSERT INTO meeting_people(meeting_id, attendee_key, person_id, source) VALUES (?, ?, ?, ?)').run(row.meeting_id, row.attendee_key, id, row.source)
      for (const row of u.domains) this.sql('INSERT INTO company_domains(domain, company_id) VALUES (?, ?)').run(row.domain, id)
      for (const member of u.members) this.writeMembership(member.id, member.ids, member.token)
      for (const m of u.meetings) this.sql('UPDATE meetings SET attendees = ? WHERE id = ?').run(m.before, m.id)
      for (const entry of u.ignored) this.sql('DELETE FROM directory_ignored WHERE kind = ? AND value = ?').run(entry.kind, entry.value)
    })
  }
  preview(kind: 'person' | 'company', source: string, target: string): MergePreview {
    if (source === target) throw new DirectoryError('invalid')
    const from = this.record(kind, source), into = this.record(kind, target)
    return { kind, source: { id: source, name: from.name }, target: { id: target, name: into.name },
      emails: kind === 'person' ? this.sql('SELECT email FROM person_emails WHERE person_id = ? ORDER BY email').all(source).map(r => String(r.email)) : [],
      aliases: kind === 'person' ? [...new Set([from.name, ...this.sql('SELECT name FROM person_aliases WHERE person_id = ? ORDER BY name_key').all(source).map(r => String(r.name))])] : [],
      domains: kind === 'company' ? this.sql('SELECT domain FROM company_domains WHERE company_id = ? ORDER BY domain').all(source).map(r => String(r.domain)) : [],
      people: kind === 'company' ? this.members(source).map(r => r.id) : [],
      meetings: this.meetingIds(kind, source, true) }
  }
  merge(kind: 'person' | 'company', source: string, target: string) {
    const preview = this.preview(kind, source, target)
    if (kind === 'person') {
      const emails = Number(this.sql('SELECT COUNT(*) AS n FROM person_emails WHERE person_id = ?').get(target)!.n) + preview.emails.length
      const aliases = new Set([...this.sql('SELECT name_key FROM person_aliases WHERE person_id = ?').all(target).map(r => String(r.name_key)), ...preview.aliases.map(key)])
      if (emails > 200 || aliases.size > 200) throw new DirectoryError('limit')
    } else if (Number(this.sql('SELECT COUNT(*) AS n FROM company_domains WHERE company_id = ?').get(target)!.n) + preview.domains.length > 200) throw new DirectoryError('limit')
    const undo = this.atomic((): Undo => {
      const from = this.record(kind, source), into = this.record(kind, target), assignment = randomUUID()
      const undo: Undo = { operation: 'merge', token: randomUUID(), expiresAt: Date.now() + 8000, kind, source: { ...from }, target: { ...into },
        emails: preview.emails, aliases: [], addedAliases: [], links: [], domains: preview.domains, targetDomains: kind === 'company' ? this.sql('SELECT domain FROM company_domains WHERE company_id = ?').all(target).map(r => String(r.domain)) : [], members: [], assignment }
      if (kind === 'person') {
        undo.aliases = this.sql('SELECT * FROM person_aliases WHERE person_id = ?').all(source)
        undo.links = this.sql('SELECT * FROM meeting_people WHERE person_id = ?').all(source)
        for (const name of preview.aliases) {
          if (!this.sql('SELECT 1 FROM person_aliases WHERE person_id = ? AND name_key = ?').get(target, key(name))) { this.alias(target, name); undo.addedAliases.push(key(name)) }
        }
        this.sql('DELETE FROM person_aliases WHERE person_id = ?').run(source)
        this.sql('UPDATE person_emails SET person_id = ? WHERE person_id = ?').run(target, source)
        this.sql('UPDATE meeting_people SET person_id = ? WHERE person_id = ?').run(target, source)
        this.sql('UPDATE directory_people SET name_set = 1, is_me = max(is_me, ?) WHERE id = ?').run(from.is_me, target)
        const before = this.membership(into)
        undo.members.push(before)
        this.writeMembership(target, [...before.ids, ...this.membership(from).ids], assignment)
        this.sql('UPDATE directory_people SET merged_into = ? WHERE id = ?').run(target, source)
      } else {
        undo.members = this.members(source)
        this.sql('UPDATE company_domains SET company_id = ? WHERE company_id = ?').run(target, source)
        for (const member of undo.members) this.writeMembership(member.id, member.ids.map(c => c === source ? target : c), assignment)
        this.sql('UPDATE companies SET merged_into = ? WHERE id = ?').run(target, source)
      }
      this.touch(kind, source); this.touch(kind, target)
      return undo
    })
    this.undo = undo
    if (kind === 'company') this.onDomainsChanged?.()
    return { preview, undo: { token: undo.token, expiresAt: undo.expiresAt }, id: target }
  }
  undoMerge(token: string) {
    const u = this.undo
    if (!u || u.token !== token || Date.now() > u.expiresAt) throw new DirectoryError('expired')
    if (u.operation === 'delete') {
      this.restoreDeleted(u)
      if (u.kind === 'company') this.onDomainsChanged?.()
      this.undo = undefined
      return { id: String(u.record.id) }
    }
    this.atomic(() => {
      const source = String(u.source.id), target = String(u.target.id)
      this.record(u.kind, target)
      if (u.kind === 'person') {
        this.sql('UPDATE directory_people SET merged_into = NULL WHERE id = ?').run(source)
        for (const email of u.emails) this.sql('UPDATE person_emails SET person_id = ? WHERE person_id = ? AND email = ?').run(source, target, email)
        for (const alias of u.aliases) this.alias(source, alias.name)
        for (const name of u.addedAliases) this.sql('DELETE FROM person_aliases WHERE person_id = ? AND name_key = ?').run(target, name)
        for (const link of u.links) this.sql('UPDATE meeting_people SET person_id = ? WHERE person_id = ? AND meeting_id = ? AND attendee_key = ? AND source = ?').run(source, target, link.meeting_id, link.attendee_key, link.source)
        if (u.source.is_me) this.sql('UPDATE directory_people SET is_me = ? WHERE id = ?').run(u.target.is_me, target)
      } else {
        // A domain-origin destination must retain a domain. A later removal cannot strand it during Undo.
        const current = this.sql('SELECT domain FROM company_domains WHERE company_id = ?').all(target).map(r => String(r.domain))
        if (u.target.from_domain && !current.some(domain => !u.domains.includes(domain))) {
          const restore = u.targetDomains.find(domain => !this.sql('SELECT 1 FROM company_domains WHERE domain = ?').get(domain))
          if (!restore) throw new DirectoryError('last-domain')
          this.sql('INSERT INTO company_domains(domain, company_id) VALUES (?, ?)').run(restore, target)
        }
        this.sql('UPDATE companies SET merged_into = NULL WHERE id = ?').run(source)
        for (const domain of u.domains) this.sql('UPDATE company_domains SET company_id = ? WHERE company_id = ? AND domain = ?').run(source, target, domain)
        // If a moved domain was explicitly removed after merging, restore it only when needed by the source invariant.
        if (u.source.from_domain && !this.sql('SELECT 1 FROM company_domains WHERE company_id = ?').get(source)) {
          const domain = u.domains.find(d => !this.sql('SELECT 1 FROM company_domains WHERE domain = ?').get(d))
          if (!domain) throw new DirectoryError('last-domain')
          this.sql('INSERT INTO company_domains(domain, company_id) VALUES (?, ?)').run(domain, source)
        }
      }
      for (const member of u.members) {
        // A later edit to the person's companies wins over Undo.
        if (this.sql('SELECT company_set FROM directory_people WHERE id = ?').get(member.id)?.company_set === u.assignment) {
          this.writeMembership(member.id, member.ids, member.token)
        }
      }
      this.touch(u.kind, source); this.touch(u.kind, target)
    })
    if (u.kind === 'company') this.onDomainsChanged?.()
    this.undo = undefined
    return { id: String(u.source.id) }
  }
}
