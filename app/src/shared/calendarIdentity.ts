/**
 * aliases: the same event on other calendars, or where a moved occurrence was. items: what a one-off event is, wherever it
 * moves. externalId and occurrence: an occurrence's series and original date, whatever identifier the calendar gives it.
 */
type CalendarIdentity = { id: string; aliases?: string[]; items?: string[]; externalId?: string; occurrence?: string }

export const eventIds = (event: CalendarIdentity): string[] => [event.id, ...(event.aliases ?? [])]
// A one-off event's id is its item and its start (a calendar link's with "|"), so moving it changes its id, not the event
const START = /^[:|]\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/
const movedFrom = (event: CalendarIdentity, id: string) => !!event.items?.some((item) => id.startsWith(item) && START.test(id.slice(item.length)))
// A Mac id written for an occurrence ends with its series and original date, so a moved one that EventKit gave its own
// identifier is still found; another occurrence of the series has another date
const sameOccurrence = (event: CalendarIdentity, id: string) => !!event.externalId && !!event.occurrence && id.endsWith(`:${event.externalId}:${event.occurrence}`)
export const matchesEvent = (event: CalendarIdentity, id: string | null): boolean => !!id && (eventIds(event).includes(id) || movedFrom(event, id) || sameOccurrence(event, id))
/** What every occurrence of a repeating event has in common: its id without the occurrence's own date */
export const seriesOf = (id: string | null | undefined): string | undefined => {
  const at = id?.search(new RegExp(START.source.slice(1))) ?? -1
  return at > 0 ? id!.slice(0, at) : undefined
}
