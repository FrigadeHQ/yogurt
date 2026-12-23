import { MAX_ICON_BYTES, DirectoryError, type DirectoryPerson, type DirectoryCompany } from '../../shared/directory'
import { iconType } from '../siteIcon'
import { applyDirectoryChange } from '../directoryChanges'
import { bool, Refusal, str, type Args } from './args'
import type { Ctx, Tool } from './server'

const id = { type: 'string', maxLength: 64, description: 'The stable person or company id returned by the directory tools.' }
const name = { type: 'string', maxLength: 200 }
const limit = { type: 'integer', minimum: 1, maximum: 1000 }
const tool = (name: string, description: string, properties: object, required: string[] = [], write = false, destructive = false): Tool => ({
  name, description, inputSchema: { type: 'object', properties, additionalProperties: false, ...(required.length ? { required } : {}) },
  annotations: { readOnlyHint: !write, destructiveHint: destructive, idempotentHint: !write, openWorldHint: false },
})
export const directoryReadTools = [
  tool('list_people', 'Everyone on a non-trashed meeting’s attendee list, plus people with saved identity details, with self pinned. Meeting membership follows saved attendees; speaker evidence only describes those links. Returns stable id, name, emails, aliases, companies, company (the first company), meeting_count, last_met and is_me. email is also returned for older clients. Pass an id, name or email as the person filter to list_meetings/search.', { limit, offset: { type: 'integer', minimum: 0 }, include_invited: { type: 'boolean', description: 'Deprecated compatibility argument; invitees are always included regardless of this value.' } }),
  tool('get_person', 'One person and their meetings, including invitations. Merged ids resolve to the destination.', { id }, ['id']),
  tool('list_companies', 'Companies with display name, domains, origin, people and meeting counts. Personal email providers never become companies.', { limit, offset: { type: 'integer', minimum: 0 } }),
  tool('get_company', 'One company, its domains, people and meetings, counting shared meetings once.', { id }, ['id']),
]
export const directoryWriteTools = [
  tool('rename_person', 'Changes a person’s display name.', { id, name }, ['id', 'name'], true),
  ...['add', 'remove'].map(verb => tool(`${verb}_person_email`, `${verb === 'add' ? 'Adds' : 'Removes'} a normalized email. Addresses belong to only one person; merge people to move an address. Existing meeting links stay.`, { id, email: { type: 'string', maxLength: 254 } }, ['id', 'email'], true)),
  ...['add', 'remove'].map(verb => tool(`${verb}_person_alias`, `${verb === 'add' ? 'Adds' : 'Removes'} a nickname for a person. Email takes precedence. Without an email, a nickname must match exactly one person.`, { id, alias: name }, ['id', 'alias'], true)),
  tool('set_person_company', 'Assigns a person to an existing company_id, creates one by name, or clears all memberships with company_id: null. Assignment changes only the first link. Provide exactly one of company_id or name. Domain edits never move people.', { id, company_id: { type: ['string', 'null'], maxLength: 64 }, name }, ['id'], true),
  tool('create_company', 'Creates a company by display name. It may have no domains.', { name }, ['name'], true),
  tool('set_company_logo', 'Set a local company logo from base64 image bytes (PNG, JPEG, WebP or ICO, up to 256 KiB). No path, URL or data prefix. Replaces automatic logos. Use preview: true first, then false with the same image to confirm.', { id, image: { type: 'string', maxLength: Math.ceil(MAX_ICON_BYTES / 3) * 4 }, preview: { type: 'boolean' } }, ['id', 'image', 'preview'], true, true),
  tool('clear_company_logo', 'Remove this company’s logo and keep showing its initial, even when website logos are enabled. Use preview: true first, then false to confirm.', { id, preview: { type: 'boolean' } }, ['id', 'preview'], true, true),
  tool('rename_company', 'Changes a company’s display name without changing its domains or people.', { id, name }, ['id', 'name'], true),
  ...['add', 'remove'].map(verb => tool(`${verb}_company_domain`, `${verb === 'add' ? 'Adds' : 'Removes'} a normalized work domain. A domain has one owner. A domain-origin company must retain one domain. People do not move.`, { id, domain: { type: 'string', maxLength: 253 } }, ['id', 'domain'], true)),
  ...['people', 'companies'].map(kind => tool(`merge_${kind}`, 'Combines two records. source and target identify the pair; keep must equal one of those ids and chooses which stays main, retaining its name. The other record moves into it. First use preview: true to inspect exactly what would move, then preview: false with the same keep to confirm. The merged record remains a redirect. Returns an Undo token valid for eight seconds.', { source: id, target: id, keep: { ...id, description: 'Required: one of source or target. This record stays main.' }, preview: { type: 'boolean' } }, ['source', 'target', 'keep', 'preview'], true, true)),
  tool('delete_person', 'Removes a person from People and every saved meeting attendee list matching their identities. Transcripts and notes stay unchanged. Their normalized emails and names/aliases are ignored in future automatic ingestion. Never allowed for self. First use preview: true, then preview: false to confirm. Returns an eight-second Undo token; use undo_directory_merge to restore.', { id, preview: { type: 'boolean' } }, ['id', 'preview'], true, true),
  tool('delete_company', 'Removes a company, clears its people’s membership without changing their meetings, and frees its domains. Those domains cannot automatically recreate a company. First use preview: true, then preview: false to confirm. Returns an eight-second Undo token; use undo_directory_merge to restore.', { id, preview: { type: 'boolean' } }, ['id', 'preview'], true, true),
  tool('undo_directory_merge', 'Undoes the latest people/company merge or deletion within eight seconds, using its Undo token. A deletion restores saved attendee lists and directory metadata exactly; conflicting subsequent edits are refused without partial changes.', { token: { type: 'string', maxLength: 64 } }, ['token'], true),
]
const messages: Record<DirectoryError['code'], string> = {
  invalid: 'Invalid directory input. Check the tool’s required fields and limits.', missing: 'That person or company no longer exists under this id. Read the directory again.',
  'email-taken': 'This email belongs to another person. Merge people instead.', 'domain-taken': 'This domain belongs to another company. Merge companies instead.',
  'personal-domain': 'Personal email domains cannot belong to a company.', 'last-domain': 'A company created from a domain must retain at least one domain.',
  limit: 'This record has reached its limit of 200 identities.', expired: 'The eight-second Undo period expired, or a newer merge or deletion replaced this Undo.',
  self: 'You cannot delete yourself from People.', conflict: 'Undo would overwrite newer changes. No changes were made.',
}
const integer = (a: Args, key: string, fallback: number, min: number, max: number) => {
  if (a[key] === undefined) return fallback
  if (typeof a[key] !== 'number' || !Number.isInteger(a[key]) || (a[key] as number) < min || (a[key] as number) > max) throw new Refusal(`${key} must be an integer from ${min} to ${max}.`)
  return a[key] as number
}
export function directoryHandlers(ctx: Ctx): Record<string, (a: Args) => Promise<string>> {
  const { d, summary } = ctx, directory = d.store.directory
  const readId = (a: Args) => str(a, 'id', { max: 64, required: true })!
  const companyMap = () => new Map(directory.companies().map(c => [c.id, { id: c.id, name: c.name }]))
  const person = (p: DirectoryPerson, companies = companyMap()) => ({ id: p.id, name: p.name, email: p.emails[0] ?? null, emails: p.emails, aliases: p.aliases,
    companies: p.companyIds.flatMap(id => companies.get(id) ?? []),
    company: p.companyId ? companies.get(p.companyId) ?? null : null,
    meeting_count: p.meetingCount, last_met: p.lastMet == null ? null : new Date(p.lastMet).toISOString(), is_me: p.isMe, listed: p.listed })
  const company = (c: DirectoryCompany) => ({ id: c.id, name: c.name, domains: c.domains, from_domain: c.fromDomain, people_count: c.peopleCount, meeting_count: c.meetingCount, last_met: c.lastMet == null ? null : new Date(c.lastMet).toISOString() })
  const meetings = (kind: 'person' | 'company', id: string) => directory.meetingIds(kind, id).flatMap(id => { const m = d.store.meeting(id); return m ? [summary(m)] : [] })
  const page = <T>(all: T[], a: Args) => { const limit = integer(a, 'limit', 200, 1, 1000), offset = integer(a, 'offset', 0, 0, 1_000_000); return all.slice(offset, offset + limit) }
  const handlers: Record<string, (a: Args) => Promise<unknown>> = {
    async list_people(a) { bool(a, 'include_invited'); const companies = companyMap(); return page(directory.people(), a).map(p => person(p, companies)) },
    async get_person(a) { const p = directory.person(readId(a)); if (!p) throw new DirectoryError('missing'); return { ...person(p), meetings: meetings('person', p.id) } },
    async list_companies(a) { return page(directory.companies(), a).map(company) },
    async get_company(a) { const c = directory.company(readId(a)); if (!c) throw new DirectoryError('missing'); const companies = companyMap(); return { ...company(c), people: directory.people().filter(p => p.companyIds.includes(c.id)).map(p => person(p, companies)), meetings: meetings('company', c.id) } },
  }
  for (const tool of directoryWriteTools) handlers[tool.name] = async a => {
    const action = tool.name === 'undo_directory_merge' ? 'undo_merge' : tool.name
    const input: Record<string, unknown> = { action }
    if (action === 'set_company_logo' || action === 'clear_company_logo') {
      const id = readId(a), preview = bool(a, 'preview')
      if (preview === undefined) throw new Refusal('Use preview: true to inspect, then false to confirm.')
      const choice = directory.companyLogoChoice(id)
      if (choice === undefined) throw new DirectoryError('missing')
      let picture: string | null = null
      if (action === 'set_company_logo') {
        const image = str(a, 'image', { required: true, max: Math.ceil(MAX_ICON_BYTES / 3) * 4 })!
        const bytes = Buffer.from(image, 'base64')
        if (bytes.toString('base64') !== image || !iconType(bytes) || !(picture = await d.app.logoImage(bytes)))
          throw new Refusal('Supply a PNG, JPEG, WebP or ICO image up to 256 KiB and 1024 pixels per side.')
      }
      const company = directory.company(id)
      if (!company || company.id !== id) throw new DirectoryError('missing')
      const cached = d.store.db.prepare('SELECT png FROM company_logo_cache WHERE domain = ?').get(company.domains[0] ?? '')
      const change = { id, name: company.name, had_logo: !!company.picture || !!cached?.png, has_logo: !!picture }
      if (preview) return { preview: change }
      if (!d.enabled() || !d.changesEnabled()) throw new Refusal('Let AI apps make changes is off.')
      if (directory.companyLogoChoice(id) !== choice) throw new DirectoryError('conflict')
      directory.setCompanyLogo(id, picture)
      d.app.changed('meetings')
      return { id, preview: change }
    }
    if (action === 'undo_merge') input.token = str(a, 'token', { max: 64, required: true })
    else if (action.startsWith('delete_')) {
      input.id = readId(a); input.preview = bool(a, 'preview')
      if (input.preview === undefined) throw new Refusal('preview is needed: true to inspect, false to confirm the deletion.')
    } else if (action.startsWith('merge_')) {
      input.source = str(a, 'source', { max: 64, required: true }); input.target = str(a, 'target', { max: 64, required: true })
      input.keep = str(a, 'keep', { max: 64, required: true })
      input.preview = bool(a, 'preview')
      if (input.preview === undefined) throw new Refusal('preview is needed: true to inspect, false to confirm the merge.')
    } else {
      if (action !== 'create_company') input.id = readId(a)
      if (action === 'set_person_company') {
        if (Object.hasOwn(a, 'company_id')) input.companyId = a.company_id === null ? null : str(a, 'company_id', { max: 64, required: true })
        if (a.name !== undefined) input.name = str(a, 'name', { max: 200, required: true })
      } else {
        const field = action.endsWith('_email') ? 'email' : action.endsWith('_alias') ? 'alias' : action.endsWith('_domain') ? 'domain' : 'name'
        input[field] = str(a, field, { max: field === 'email' ? 254 : field === 'domain' ? 253 : 200, required: true })
      }
    }
    const result = applyDirectoryChange(d.store, input)
    if (!result.preview || result.undo) d.app.changed('meetings')
    return result
  }
  return Object.fromEntries(Object.entries(handlers).map(([name, handler]) => [name, async (args: Args) => {
    try { return JSON.stringify(await handler(args), null, 2) }
    catch (error) { if (error instanceof DirectoryError) throw new Refusal(messages[error.code]); throw error }
  }]))
}
