import type { DatabaseSync } from 'node:sqlite'
import { Directory } from './directory'
import { normalizedEmail } from '../shared/people'

/** Restore directory data before linking imported meetings. Existing local edits and identity owners win. */
export function mergeDirectoryBackup(into: DatabaseSync, from: DatabaseSync, meetings: string[]) {
  const directory = new Directory(into)
  const has = (name: string) => !!from.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name)
  if (has('directory_ignored')) for (const row of from.prepare('SELECT * FROM directory_ignored').iterate()) {
    into.prepare('INSERT OR IGNORE INTO directory_ignored(kind, value) VALUES (?, ?)').run(row.kind, row.value)
  }
  if (has('directory_people') && has('companies')) {
    const companies = new Map<string, string>(), people = new Map<string, string>()
    for (const row of from.prepare('SELECT * FROM companies WHERE merged_into IS NULL').iterate()) {
      if (row.deleted_at != null || into.prepare('SELECT deleted_at FROM companies WHERE id = ?').get(row.id)?.deleted_at != null) continue
      const domains = from.prepare('SELECT domain FROM company_domains WHERE company_id = ?').all(row.id).map(r => String(r.domain))
      if (row.from_domain && domains.length && domains.every(domain => into.prepare("SELECT 1 FROM directory_ignored WHERE kind = 'domain' AND value = ?").get(domain))) continue
      const existing = directory.canonical('company', String(row.id)) ?? domains.map(domain => into.prepare('SELECT company_id FROM company_domains WHERE domain = ?').get(domain)?.company_id).find(Boolean)
      const id = String(existing ?? row.id)
      companies.set(String(row.id), id)
      if (!existing) into.prepare('INSERT INTO companies(id, name, picture, from_domain, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, row.name, row.picture, row.from_domain, row.created_at, row.updated_at)
      for (const domain of domains) into.prepare('INSERT OR IGNORE INTO company_domains(domain, company_id) VALUES (?, ?)').run(domain, id)
    }
    const otherLinks = has('person_other_companies') && from.prepare('SELECT company_id FROM person_other_companies WHERE person_id = ? ORDER BY rowid')
    for (const row of from.prepare('SELECT * FROM directory_people WHERE merged_into IS NULL').iterate()) {
      if (row.deleted_at != null || into.prepare('SELECT deleted_at FROM directory_people WHERE id = ?').get(row.id)?.deleted_at != null) continue
      const emails = from.prepare('SELECT email FROM person_emails WHERE person_id = ?').all(row.id).map(r => String(r.email))
      if (!row.is_me && !directory.filterAttendees((emails.length ? emails : [null]).map(email => ({ name: String(row.name), email }))).length) continue
      const existing = directory.canonical('person', String(row.id)) ?? emails.map(email => directory.resolve({ name: '', email })).find(Boolean)
      const id = String(existing ?? row.id)
      people.set(String(row.id), id)
      if (!existing) {
        const links = [row.company_id, ...(otherLinks ? otherLinks.all(row.id).map(r => r.company_id) : [])]
        const [first, ...others] = new Set(links.flatMap(link => companies.get(String(link)) ?? []))
        into.prepare('INSERT INTO directory_people(id, name, name_key, name_set, is_me, picture, company_id, company_set, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .run(id, row.name, row.name_key, row.name_set, row.is_me, row.picture, first ?? null, row.company_set, row.created_at, row.updated_at)
        for (const other of others) into.prepare('INSERT INTO person_other_companies(person_id, company_id) VALUES (?, ?)').run(id, other)
      }
      for (const email of emails) if (normalizedEmail(email)) into.prepare('INSERT OR IGNORE INTO person_emails(email, person_id) VALUES (?, ?)').run(email, id)
      if (!existing && !otherLinks) directory.backfillCompanies(id)
      for (const alias of from.prepare('SELECT name, name_key FROM person_aliases WHERE person_id = ?').all(row.id)) into.prepare('INSERT OR IGNORE INTO person_aliases(person_id, name, name_key) VALUES (?, ?, ?)').run(id, alias.name, alias.name_key)
    }
    // Preserve redirects, including old IDs saved in navigation or an AI app's context.
    for (const [table, mapping] of [['companies', companies], ['directory_people', people]] as const) {
      const source = new Directory(from)
      for (const row of from.prepare(`SELECT * FROM ${table} WHERE merged_into IS NOT NULL`).iterate()) {
        if (into.prepare(`SELECT 1 FROM ${table} WHERE id = ?`).get(row.id)) continue
        const target = source.canonical(table === 'companies' ? 'company' : 'person', String(row.id))
        const mapped = target && mapping.get(target)
        if (!mapped) continue
        if (table === 'companies') into.prepare('INSERT INTO companies(id, name, picture, from_domain, created_at, updated_at, merged_into) VALUES (?, ?, ?, ?, ?, ?, ?)').run(row.id, row.name, row.picture, row.from_domain, row.created_at, row.updated_at, mapped)
        else into.prepare('INSERT INTO directory_people(id, name, name_key, is_me, picture, created_at, updated_at, merged_into) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(row.id, row.name, row.name_key, row.is_me, row.picture, row.created_at, row.updated_at, mapped)
      }
    }
    if (has('meeting_people')) for (const meeting of meetings) for (const row of from.prepare('SELECT * FROM meeting_people WHERE meeting_id = ?').all(meeting)) {
      // If an imported address already identifies a different local person, that email wins.
      const address = String(row.attendee_key).startsWith('email:') ? String(row.attendee_key).slice(6) : null
      if (!directory.filterAttendees([{ email: address, name: address ? '' : String(row.attendee_key).slice(5) }]).length) continue
      const person = address && directory.resolve({ name: '', email: address }) || people.get(String(row.person_id))
      if (person) into.prepare('INSERT OR IGNORE INTO meeting_people(meeting_id, attendee_key, person_id, source) VALUES (?, ?, ?, ?)').run(meeting, row.attendee_key, person, row.source)
    }
  }
  for (const id of meetings) {
    const row = into.prepare('SELECT * FROM meetings WHERE id = ?').get(id)
    if (row) directory.ingestMeeting(row)
  }
}
