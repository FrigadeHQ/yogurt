import type { Meeting, Person } from '../main/store'
import { companyDomain, isRoom, normalizedEmail } from './people'

/** The shapes a summary can be written in. general is the one every summary had before there were others. */
export const SUMMARY_TEMPLATES = ['general', 'one-on-one', 'standup'] as const
export type SummaryTemplate = (typeof SUMMARY_TEMPLATES)[number]
export const isSummaryTemplate = (x: unknown): x is SummaryTemplate => SUMMARY_TEMPLATES.includes(x as SummaryTemplate)

const STANDUP = /(?<![\p{L}\p{N}])(?:stand[\s-]?ups?|daily (?:scrum|sync|huddle|check-?in))(?![\p{L}\p{N}])|^\s*daily\s*$/iu
/** "1:1", "1-1", "1on1", "one-on-one"; never part of a time (11:15) or a date (1-1-2026) */
const ONE_ON_ONE = /(?<![\p{L}\p{N}]|\d[-.:])(?:1\s?[:x–-]\s?1s?|1[\s-]?on[\s-]?1s?|one[\s-](?:on|to)[\s-]ones?)(?![\p{L}\p{N}]|[-.:/]\d)/iu
/** what a title of two names has besides them ("Maya and Eric weekly sync") */
const FILLER = new Set(['and', 'with', 'x', 'sync', 'catch', 'up', 'catchup', 'check', 'in', 'checkin', 'chat', 'weekly', 'biweekly', 'monthly', 'meeting'])

const words = (s: string) => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []

/** The template a meeting looks like, from its title and who was invited. Anything unclear is general. */
export function suggestTemplate(m: Pick<Meeting, 'title' | 'attendees' | 'ownEmail'>, me = ''): SummaryTemplate {
  const people = m.attendees.filter((p) => !isRoom(p))
  const own = normalizedEmail(m.ownEmail), myName = words(me).join(' ')
  const isMe = (p: Person) => (!!own && normalizedEmail(p.email) === own) || (!!myName && words(p.name ?? '').join(' ') === myName)
  const others = people.filter((p) => !isMe(p))
  // when the invite doesn't tell which one is the person themselves, two people are still the two of a 1:1
  const two = others.length <= (others.length < people.length ? 1 : 2)
  if (two && ONE_ON_ONE.test(m.title)) return 'one-on-one'
  if (STANDUP.test(m.title)) return 'standup'
  return others.length === 1 && namesBoth(m.title, others[0], [me, ...people.filter(isMe).map((p) => p.name ?? '')], own) ? 'one-on-one' : 'general'
}

/** "Maya / Eric": the title is the two people and nothing else, and they aren't from two companies */
function namesBoth(title: string, other: Person, mine: string[], ownEmail: string | null): boolean {
  const home = companyDomain({ email: ownEmail }), theirs = companyDomain(other)
  if (home && theirs && home !== theirs) return false
  const said = words(title), me = mine.flatMap(words), them: string[] = words(other.name ?? '')
  return said.some((w) => me.includes(w)) && said.some((w) => them.includes(w) && !me.includes(w))
    && said.every((w) => me.includes(w) || them.includes(w) || FILLER.has(w))
}
