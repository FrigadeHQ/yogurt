import type { DirectoryCompany, DirectoryPerson } from './directory'

export type DirectorySort = {
  by: 'meetingCount' | 'peopleCount' | 'lastMet' | 'name'
  direction: 'asc' | 'desc'
}

export const mostMeetings: DirectorySort = { by: 'meetingCount', direction: 'desc' }

type Entry = DirectoryPerson | DirectoryCompany

export function directoryOrder({ by, direction }: DirectorySort, locale: string) {
  const names = new Intl.Collator(locale, { numeric: true, sensitivity: 'base' })
  const sign = direction === 'asc' ? 1 : -1
  return (a: Entry, b: Entry) => {
    if ('isMe' in a && 'isMe' in b && a.isMe !== b.isMe) return a.isMe ? -1 : 1
    // Always put entries without a date last when sorting by date.
    if (by === 'lastMet' && (a.lastMet == null) !== (b.lastMet == null)) return a.lastMet == null ? 1 : -1
    const recent = (b.lastMet ?? Number.MIN_SAFE_INTEGER) - (a.lastMet ?? Number.MIN_SAFE_INTEGER)
    const primary = by === 'name' ? names.compare(a.name, b.name)
      : by === 'lastMet' ? -recent
      : by === 'peopleCount' && 'peopleCount' in a && 'peopleCount' in b ? a.peopleCount - b.peopleCount
      : a.meetingCount - b.meetingCount
    return sign * primary || recent || names.compare(a.name, b.name) || a.id.localeCompare(b.id)
  }
}
