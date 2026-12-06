import { app, ipcMain } from 'electron'
import { searchPersonKey } from '../shared/searchPeople'
import { PALETTE_MEETINGS, SEARCH_FILTER_LIMIT, SEARCH_PAGE_SIZE } from '../shared/searchQuery'
import type { MeetingSearch, Person, SearchResult } from '../shared/types'
import { language as uiLanguage } from '../shared/i18n'
import { isId } from './ipcArgs'
import { isFake } from './paths'
import type { SearchHit, Store } from './store'
import { searchPeopleIndex } from './people'

const searchLocale = () => ({ locale: app.getLocale(), language: uiLanguage() })
function validPeople(store: Store, people: unknown): people is Person[] | undefined {
  if (people === undefined) return true
  if (!Array.isArray(people) || people.length > SEARCH_FILTER_LIMIT || people.some(p =>
    !p || typeof p.name !== 'string' || !(p.email === null || typeof p.email === 'string'))) return false
  if (!people.length) return true
  const known = new Set([...searchPeopleIndex(store.db).meetingCounts.keys()].map(searchPersonKey))
  return people.every(p => known.has(searchPersonKey(p)))
}

function resultCards(store: Store, folder?: string, hits?: SearchHit[]): SearchResult[] {
  if (hits && !hits.length) return []
  const cards = store.meetingCards({ limit: hits?.length ?? 3, folder, ids: hits?.map(h => h.meetingId) })
  const byId = new Map(cards.map(c => [c.id, c]))
  return (hits ?? cards.map(c => ({ meetingId: c.id, parts: [], confident: false, snippetField: undefined }))).flatMap(hit => {
    const card = byId.get(hit.meetingId)
    if (!card) return []
    return [{ meetingId: card.id, title: card.title, startedAt: card.startedAt, attendees: card.attendees,
      folder: card.folders?.find(f => f.id === folder) ?? card.folders?.[0],
      preview: card.preview, parts: hit.parts, confident: hit.confident, snippetField: hit.snippetField }]
  })
}

function validRequest(store: Store, value: unknown): value is MeetingSearch {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const r = value as Record<string, unknown>
  const date = r.date as MeetingSearch['date']
  const choices = (value: unknown, valid: (v: unknown) => boolean) => value === undefined || Array.isArray(value) && value.length <= SEARCH_FILTER_LIMIT && value.every(valid)
  return typeof r.text === 'string' && r.text.length <= 200 && r.folder === undefined && r.company === undefined
    && choices(r.folders, isId)
    && choices(r.companies, c => typeof c === 'string' && c.length <= 253 && /^[^\s@]+\.[^\s@]+$/.test(c))
    && (r.field === undefined || ['title', 'mine', 'summary', 'transcript'].some(f => f === r.field))
    && (r.newest === undefined || typeof r.newest === 'boolean')
    && (r.offset === undefined || typeof r.offset === 'number' && Number.isSafeInteger(r.offset) && r.offset >= 0)
    && (date === undefined || !!date && Number.isSafeInteger(date.start) && Number.isSafeInteger(date.end) && date.start < date.end)
    && validPeople(store, r.people)
}

export function hookSearch(store: Store) {
  ipcMain.handle('search:people', () => store.searchPeople())
  ipcMain.handle('search:companies', () => searchPeopleIndex(store.db).companies)
  ipcMain.handle('search:people-with-counts', () =>
    Array.from(searchPeopleIndex(store.db).meetingCounts, ([person, count]) => ({ ...person, count })))
  ipcMain.handle('search:query', async (_e, q: unknown, folder: unknown, people: unknown) => {
    if (typeof q !== 'string' || folder !== undefined && !isId(folder) || !validPeople(store, people)) return []
    const query = q.slice(0, 200)
    if (isFake() && process.env.YOGURT_FAKE_SEARCH_SLOW === '1' && query.trim().length <= 4) await new Promise(r => setTimeout(r, 1000))
    const hits = query.trim() || people?.length ? store.search(query, PALETTE_MEETINGS, folder, { ...searchLocale(), people }) : undefined
    return resultCards(store, folder, hits)
  })
  ipcMain.handle('search:page', (_e, request: unknown) => {
    if (!validRequest(store, request)) return { results: [], total: 0 }
    const { text, folders, people, date, companies, field, newest, offset } = request
    const { hits, total } = store.searchPage(text, SEARCH_PAGE_SIZE, undefined, { ...searchLocale(), people, date, folders, companies, field, newest, offset }, true)
    return { results: resultCards(store, undefined, hits), total }
  })
}
