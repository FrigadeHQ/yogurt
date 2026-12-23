import { DirectoryError, type DirectoryChange, type DirectoryResult } from '../shared/directory'
import type { Store } from './store'

const text = (value: unknown, max: number) => {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new DirectoryError('invalid')
  return value.trim()
}
const id = (value: unknown) => { const v = text(value, 64); if (!/^[\w-]+$/.test(v)) throw new DirectoryError('invalid'); return v }

/** Treat IPC as untrusted too. No writes happen until every argument for an operation has been checked. */
export function applyDirectoryChange(store: Store, input: unknown): DirectoryResult {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new DirectoryError('invalid')
  const a = input as Record<string, unknown>, d = store.directory
  switch (a.action as DirectoryChange['action']) {
    case 'rename_person': d.renamePerson(id(a.id), text(a.name, 200)); break
    case 'add_person_email': d.addEmail(id(a.id), text(a.email, 254)); break
    case 'remove_person_email': d.removeEmail(id(a.id), text(a.email, 254)); break
    case 'add_person_alias': d.addAlias(id(a.id), text(a.alias, 200)); break
    case 'remove_person_alias': d.removeAlias(id(a.id), text(a.alias, 200)); break
    case 'set_person_company': {
      if (a.name !== undefined && a.companyId !== undefined || a.name === undefined && a.companyId === undefined) throw new DirectoryError('invalid')
      const personId = id(a.id), name = a.name === undefined ? undefined : text(a.name, 200)
      const companyId = a.companyId === undefined || a.companyId === null ? null : id(a.companyId)
      d.setCompany(personId, companyId, name); break
    }
    case 'create_company': return { id: d.createCompany(text(a.name, 200)) }
    case 'rename_company': d.renameCompany(id(a.id), text(a.name, 200)); break
    case 'add_company_domain': d.addDomain(id(a.id), text(a.domain, 253)); break
    case 'remove_company_domain': d.removeDomain(id(a.id), text(a.domain, 253)); break
    case 'merge_people': case 'merge_companies': {
      if (typeof a.preview !== 'boolean') throw new DirectoryError('invalid')
      const kind = a.action === 'merge_people' ? 'person' : 'company', first = id(a.source), second = id(a.target), keep = id(a.keep)
      if (keep !== first && keep !== second) throw new DirectoryError('invalid')
      const source = keep === first ? second : first
      return a.preview ? { preview: d.preview(kind, source, keep) } : d.merge(kind, source, keep)
    }
    case 'delete_person': case 'delete_company': {
      if (typeof a.preview !== 'boolean') throw new DirectoryError('invalid')
      const kind = a.action === 'delete_person' ? 'person' : 'company', entityId = id(a.id)
      return a.preview ? { preview: d.previewDelete(kind, entityId) } : d.delete(kind, entityId)
    }
    case 'undo_merge': return d.undoMerge(id(a.token))
    default: throw new DirectoryError('invalid')
  }
  return { id: a.id as string }
}
