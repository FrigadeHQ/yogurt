import type { DatabaseSync } from 'node:sqlite'
import type { Person } from './store'
import type { SearchCompany, SearchIdentity, SearchPerson } from '../shared/types'
import { attendeeCompanies, Directory } from './directory'
import { attendeeMembership, personEmail, resolvedPersonName } from '../shared/people'
type PersonRow = { display_name: string | null; seen_names: string; first_seen: number; last_seen: number }
export function rememberPeople(db: DatabaseSync, people: Person[], at = Date.now()) {
  const get = db.prepare('SELECT * FROM people WHERE email = ?')
  const put = db.prepare(`INSERT INTO people (email, display_name, seen_names, first_seen, last_seen) VALUES (?, NULL, ?, ?, ?)
    ON CONFLICT(email) DO UPDATE SET seen_names = excluded.seen_names, first_seen = min(people.first_seen, excluded.first_seen), last_seen = max(people.last_seen, excluded.last_seen)`)
  for (const p of people) {
    if (!p.email?.trim()) continue
    const email = personEmail(p.email), old = get.get(email) as PersonRow | undefined
    const names = [...new Set([...(old ? JSON.parse(old.seen_names) as string[] : []), p.name].filter(Boolean))]
    put.run(email, JSON.stringify(names), at, at)
  }
}
/** Resolve a whole library against a single snapshot, keeping the name supplied by each meeting. */
export function peopleDirectory(db: DatabaseSync) {
  const rows = db.prepare('SELECT email, display_name, seen_names FROM people').all() as (PersonRow & { email: string })[]
  const directory = new Map(rows.map(r => [r.email, r]))
  return (people: Person[]) => resolvePeople(db, people, directory)
}

export function resolvePeople(db: DatabaseSync, people: Person[], directory?: Map<string, PersonRow>): Person[] {
  // prepared at the first address: most calls are one of many (a meeting each) and many meetings have none
  let get: ReturnType<DatabaseSync['prepare']> | undefined
  return people.map(p => {
    if (!p.email?.trim()) return p
    const email = personEmail(p.email), row = directory ? directory.get(email) : (get ??= db.prepare('SELECT * FROM people WHERE email = ?')).get(email) as PersonRow | undefined
    return { email, name: resolvedPersonName(email, row?.display_name ?? null, row ? [...JSON.parse(row.seen_names), p.name] : [p.name]) }
  })
}

// Read membership through the same resolver as the profile. Skip pictures and speaker evidence on the typing path.
export function searchPeopleIndex(db: DatabaseSync, includeProfiles = false) {
  const directory = new Directory(db)
  const byId = new Map<string, SearchPerson>(), employers = new Map<string, SearchCompany>()
  const owners = new Map<string, string>(), domains = new Map<string, string>()
  const retained: string[] = []
  const profiles = includeProfiles ? directory.profileRows('p.id, p.name, p.company_id')
    : db.prepare('SELECT id, name, company_id FROM directory_people WHERE merged_into IS NULL AND deleted_at IS NULL').iterate()
  for (const row of profiles) {
    const personId = String(row.id)
    if (row.retained) retained.push(personId)
    byId.set(personId, { personId, name: String(row.name), email: null, emails: [], aliases: [], companyId: row.company_id as string | null, count: 0 })
  }
  for (const row of db.prepare('SELECT person_id, email FROM person_emails ORDER BY email').iterate()) {
    const p = byId.get(String(row.person_id))
    if (!p) continue
    p.email ??= String(row.email)
    p.emails.push(String(row.email))
    owners.set(String(row.email), p.personId)
  }
  for (const row of db.prepare('SELECT person_id, name FROM person_aliases ORDER BY name_key').iterate()) {
    byId.get(String(row.person_id))?.aliases.push(String(row.name))
  }
  for (const row of db.prepare('SELECT id, name FROM companies WHERE merged_into IS NULL AND deleted_at IS NULL').iterate()) {
    employers.set(String(row.id), { id: String(row.id), name: String(row.name), domains: [], count: 0 })
  }
  for (const row of db.prepare('SELECT domain, company_id FROM company_domains ORDER BY rowid').iterate()) {
    domains.set(String(row.domain), String(row.company_id))
    employers.get(String(row.company_id))?.domains.push(String(row.domain))
  }
  const companiesFor = attendeeCompanies(directory.companyLinks(), domains)
  const meetingCompanies = new Map<string, Set<string>>()
  const members = new Map<string, SearchPerson[]>()
  const seen = new Set<SearchPerson>()
  const filter = directory.attendeeFilter()
  for (const row of db.prepare('SELECT id, attendees FROM meetings WHERE trashed_at IS NULL ORDER BY started_at DESC, id DESC').iterate()) {
    const attendees = directory.meetingAttendees(row, owners, filter)
    const ids = new Set(attendees.map(p => p.id))
    const guests: SearchPerson[] = [], companies = new Set(attendees.flatMap(companiesFor))
    meetingCompanies.set(String(row.id), companies)
    for (const id of ids) {
      const person = byId.get(id)
      if (!person) continue
      person.count++
      guests.push(person)
      seen.add(person)
    }
    for (const id of companies) {
      const company = employers.get(id)
      if (company) company.count++
    }
    members.set(String(row.id), guests)
  }
  if (includeProfiles) {
    // Navigation also includes saved profiles with no live meetings. Old filters follow merges.
    for (const id of retained) seen.add(byId.get(id)!)
    for (const kind of ['person', 'company'] as const) {
      const table = kind === 'person' ? 'directory_people' : 'companies'
      for (const row of db.prepare(`SELECT id FROM ${table} WHERE merged_into IS NOT NULL AND deleted_at IS NULL`).iterate()) {
        const target = directory.canonical(kind, String(row.id))
        const current = target && (kind === 'person' ? byId : employers).get(target)
        if (current) (current.mergedIds ??= []).push(String(row.id))
      }
    }
  }
  // Newest meetings were read first, so a stable sort breaks ties by recency.
  const people = [...seen].sort((a, b) => b.count - a.count)
  const companies = [...employers.values()].filter(c => includeProfiles || c.count).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
  const resolve = (p: SearchIdentity) => {
    const id = directory.searchPersonId(p)
    return id ? byId.get(id) : undefined
  }
  const companyId = (value: string) => domains.get(value) ?? directory.canonical('company', value)
  return { people, companies, members, meetingCompanies, resolve, companyId }
}

export function backfillPeople(db: DatabaseSync) {
  db.exec('SAVEPOINT people_backfill')
  try {
    for (const row of db.prepare('SELECT id, attendees, started_at FROM meetings ORDER BY started_at, id').all()) {
      const people = JSON.parse(String(row.attendees)) as Person[]
      rememberPeople(db, people, Number(row.started_at))
      // Convert only a matching old baseline; a real membership change must keep its existing hint.
      db.prepare('UPDATE notes SET written_with = ? WHERE meeting_id = ? AND written_with = ?')
        .run(attendeeMembership(people), String(row.id), people.map(p => p.name).join(', '))
    }
    db.exec('RELEASE people_backfill')
  } catch (e) { db.exec('ROLLBACK TO people_backfill; RELEASE people_backfill'); throw e }
}
/** Existing local overrides win; older backups still backfill from their attendee JSON. */
export function mergePeople(into: DatabaseSync, from: DatabaseSync) {
  if (!from.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'people'").get()) return
  for (const row of from.prepare('SELECT * FROM people').all()) {
    const names = JSON.parse(String(row.seen_names)) as string[]
    rememberPeople(into, (names.length ? names : [String(row.email)]).map(name => ({ name, email: String(row.email) })), Number(row.first_seen))
    into.prepare('UPDATE people SET display_name = coalesce(display_name, ?), last_seen = max(last_seen, ?) WHERE email = ?')
      .run(row.display_name, row.last_seen, personEmail(String(row.email)))
  }
}
