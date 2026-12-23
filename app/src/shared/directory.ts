import type { MeetingCard } from './types'

export type AttendanceSource = 'invited' | 'heard' | 'confirmed'
export type DirectoryPerson = {
  id: string; name: string; isMe: boolean; picture: string | null
  emails: string[]; aliases: string[]; companyId: string | null; companyIds: string[]
  meetingCount: number; lastMet: number | null; listed: boolean
  createdAt: number; updatedAt: number
}
export type DirectoryCompany = {
  id: string; name: string; picture: string | null; fromDomain: boolean; domains: string[]
  peopleCount: number; meetingCount: number; lastMet: number | null; createdAt: number; updatedAt: number
}
export const MAX_ICON_BYTES = 256 * 1024
export type LogoStatus = { total: number; checked: number; found: number; active: string[]; missing: string[]; available: string[]; companies?: Record<string, { name: string; picture: string | null }> }
export type DirectorySnapshot = { people: DirectoryPerson[]; companies: DirectoryCompany[] }
export type PersonDetails = DirectoryPerson & { meetings: MeetingCard[] }
export type CompanyDetails = DirectoryCompany & { people: DirectoryPerson[]; meetings: MeetingCard[] }
export type MergePreview = {
  kind: 'person' | 'company'; source: { id: string; name: string }; target: { id: string; name: string }
  emails: string[]; aliases: string[]; domains: string[]; people: string[]; meetings: string[]
}
export type DeletePreview = {
  kind: 'person' | 'company'; id: string; name: string
  emails: string[]; aliases: string[]; domains: string[]; people: string[]
  /** Saved attendee lists that change, including Trash; linkedMeetings uses the same membership. */
  meetings: string[]; linkedMeetings: string[]
}
export type DirectoryChange =
  | { action: 'rename_person' | 'rename_company'; id: string; name: string }
  | { action: 'add_person_email' | 'remove_person_email'; id: string; email: string }
  | { action: 'add_person_alias' | 'remove_person_alias'; id: string; alias: string }
  | { action: 'set_person_company'; id: string; companyId?: string | null; name?: string }
  | { action: 'create_company'; name: string }
  | { action: 'add_company_domain' | 'remove_company_domain'; id: string; domain: string }
  | { action: 'merge_people' | 'merge_companies'; source: string; target: string; keep: string; preview: boolean }
  | { action: 'delete_person' | 'delete_company'; id: string; preview: boolean }
  | { action: 'undo_merge'; token: string }
export type DirectoryResult = { id?: string; preview?: MergePreview | DeletePreview; undo?: { token: string; expiresAt: number } }
export type DirectoryErrorCode = 'invalid' | 'missing' | 'email-taken' | 'domain-taken' | 'personal-domain' | 'last-domain' | 'limit' | 'expired' | 'self' | 'conflict'
export class DirectoryError extends Error {
  constructor(readonly code: DirectoryErrorCode) { super(code) }
}
export const directoryNameKey = (value: string) => value.trim().replace(/\s+/g, ' ').toLowerCase()
export const personRoute = (id: string) => `/people/${id}`
export const companyRoute = (id: string) => `/people/companies/${id}`

/** Only a small local PNG may be used as an avatar, including after importing a backup. */
export const isCompanyLogo = (value: unknown): value is string => typeof value === 'string' && value.length <= 32768
  && /^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+=*$/.test(value)
