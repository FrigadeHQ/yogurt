/** aliases: the same event on other calendars, or where a moved occurrence was. items: what a one-off event is, wherever it moves. */
type CalendarIdentity = { id: string; aliases?: string[]; items?: string[] }

export const eventIds = (event: CalendarIdentity): string[] => [event.id, ...(event.aliases ?? [])]
// A one-off event's id is its item and its start (a calendar link's with "|"), so moving it changes its id, not the event
const START = /^[:|]\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/
const movedFrom = (event: CalendarIdentity, id: string) => !!event.items?.some((item) => id.startsWith(item) && START.test(id.slice(item.length)))
export const matchesEvent = (event: CalendarIdentity, id: string | null): boolean => !!id && (eventIds(event).includes(id) || movedFrom(event, id))
