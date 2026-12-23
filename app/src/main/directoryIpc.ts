import { ipcMain } from 'electron'
import { iconType } from './siteIcon'
import { DirectoryError, isCompanyLogo, MAX_ICON_BYTES } from '../shared/directory'
import { isId } from './ipcArgs'
import { applyDirectoryChange } from './directoryChanges'
import type { companyLogos } from './companyLogos'
import type { Store } from './store'

export function hookDirectory({ store, changed, logos, encode }: {
  store: Store; changed(): void; logos?: ReturnType<typeof companyLogos>; encode?(bytes: Buffer): Promise<string | null>
}) {
  const d = store.directory
  // A meeting or an import can add many domains in one transaction. Read them after it commits.
  let scheduled = false
  d.onDomainsChanged = () => {
    if (scheduled || !logos) return
    scheduled = true
    queueMicrotask(() => {
      scheduled = false
      void logos.refresh().catch(() => {})
    })
  }
  ipcMain.handle('directory:logo-status', (_event, details: unknown) => logos?.status(details === true))
  ipcMain.handle('directory:retry-logos', () => { void logos?.retry().catch(() => {}) })
  ipcMain.handle('directory:set-logo', async (_event, id: unknown, input: unknown) => {
    if (!isId(id)) return false
    const choice = d.companyLogoChoice(id)
    if (choice === undefined) return false
    let picture: string | null = null
    if (input !== null) {
      if (!encode || !(input instanceof Uint8Array) || input.byteLength > MAX_ICON_BYTES) return false
      const bytes = Buffer.from(input)
      if (!iconType(bytes)) return false
      picture = await encode(bytes)
      if (!isCompanyLogo(picture) || d.companyLogoChoice(id) !== choice) return false
    }
    d.setCompanyLogo(id, picture)
    changed()
    return true
  })
  ipcMain.handle('directory:list', () => {
    const companies = d.companies()
    return { people: d.people(true), companies: logos?.list(companies) ?? companies }
  })
  ipcMain.handle('directory:person', (_event, id: unknown) => {
    if (!isId(id)) return null
    const person = d.person(id)
    return person ? { ...person, meetings: store.meetingCards({ ids: d.meetingIds('person', person.id), limit: -1 }) } : null
  })
  ipcMain.handle('directory:company', (_event, id: unknown) => {
    if (!isId(id)) return null
    const row = d.company(id)
    const company = row && logos ? logos.list([row])[0] : row
    return company ? { ...company, people: d.people().filter(p => p.companyIds.includes(company.id)), meetings: store.meetingCards({ ids: d.meetingIds('company', company.id), limit: -1 }) } : null
  })
  ipcMain.handle('directory:attendees', (_event, id: unknown) => {
    const meeting = isId(id) ? store.meeting(id) : undefined
    const row = meeting && store.db.prepare('SELECT attendees FROM meetings WHERE id = ?').get(meeting.id)
    const people = row ? JSON.parse(String(row.attendees)) as import('./store').Person[] : []
    return { ids: meeting ? people.map(p => d.attendeeId(meeting.id, p)) : [], sources: meeting ? d.attendeeSources(meeting.id, people) : [],
      me: meeting ? String(store.db.prepare('SELECT id FROM directory_people WHERE is_me = 1 AND merged_into IS NULL LIMIT 1').get()?.id ?? '') || null : null }
  })
  ipcMain.handle('directory:change', (_event, input: unknown) => {
    try {
      const value = applyDirectoryChange(store, input)
      if (!value.preview || value.undo) changed()
      return { ok: true, value }
    } catch (error) {
      if (error instanceof DirectoryError) return { ok: false, error: error.code }
      throw error
    }
  })
}
