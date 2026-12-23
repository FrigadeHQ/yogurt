import { join } from 'node:path'
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads'
import { meetingListTime } from '../shared/dates'
import { isId } from './ipcArgs'
import { PALETTE_MEETINGS, SEARCH_FILTER_LIMIT, shortTitleQuery, type SearchOptions } from '../shared/searchQuery'
import type { SearchIdentity, SearchResult } from '../shared/types'
import { Store, type SearchHit } from './store'
import { askSearch, type AskThread } from './library/agentTools'
import { Library } from './library/store'

export function validPeople(store: Store, people: unknown): people is SearchIdentity[] | undefined {
  if (people === undefined) return true
  if (!Array.isArray(people) || people.length > SEARCH_FILTER_LIMIT || people.some(p =>
    !p || typeof p.name !== 'string' || !(p.email === null || typeof p.email === 'string'))) return false
  return people.every(p => (p.personId === undefined || isId(p.personId)) && !!store.directory.searchPersonId(p))
}

export function validCompanies(companies: unknown): companies is string[] | undefined {
  return companies === undefined || Array.isArray(companies) && companies.length <= SEARCH_FILTER_LIMIT &&
    companies.every(c => isId(c) || typeof c === 'string' && c.length <= 253 && /^[^\s@]+\.[^\s@]+$/.test(c))
}

export function resultCards(store: Store, folder?: string, hits?: SearchHit[]): SearchResult[] {
  if (hits && !hits.length) return []
  const cards = store.meetingCards({ limit: hits?.length ?? 3, folder, ids: hits?.map(h => h.meetingId) })
  const byId = new Map(cards.map(c => [c.id, c]))
  return (hits ?? cards.map(c => ({ meetingId: c.id, parts: [], confident: false, snippetField: undefined }))).flatMap(hit => {
    const card = byId.get(hit.meetingId)
    if (!card) return []
    return [{ meetingId: card.id, title: card.title, startedAt: meetingListTime(card), attendees: card.attendees,
      folder: card.folders?.find(f => f.id === folder) ?? card.folders?.[0], folders: card.folders,
      preview: card.gist ?? card.preview, parts: hit.parts, confident: hit.confident, snippetField: hit.snippetField }]
  })
}

/** ⌘K's meetings: what was typed, in this folder, with these people (unchecked, from the window) */
export function paletteSearch(store: Store, q: string, folder: string | undefined, people: unknown, locale: SearchOptions, companies?: unknown): SearchResult[] {
  if (!validPeople(store, people) || !validCompanies(companies)) return []
  const hits = q.trim() || people?.length || companies?.length ? store.searchPage(q, PALETTE_MEETINGS, folder,
    { ...locale, people, companies, field: shortTitleQuery(q) ? 'title' : undefined }).hits : undefined
  return resultCards(store, folder, hits)
}

function searches(store: Store) {
  return {
    palette: (q: string, folder: string | undefined, people: unknown, locale: SearchOptions, companies?: unknown) => paletteSearch(store, q, folder, people, locale, companies),
    ...askSearch({ store, library: new Library(store.db) }),
  }
}
type Searches = ReturnType<typeof searches>
type Request = { id: number; name: keyof Searches; args: Parameters<Searches[keyof Searches]> }
type Answer = { id: number; results?: unknown; error?: string }

const spawnSearch = (file: string) => new Worker(join(__dirname, 'search.js'), { workerData: { search: file } })

/** One read-only connection per thread. A long transcript search mustn't queue ahead of typing in the palette. */
function reader(spawn: () => Worker) {
  let worker: Worker | undefined, last = 0
  const waiting = new Map<number, { resolve(results: unknown): void; reject(e: Error): void }>()
  return <K extends keyof Searches>(name: K) => (...args: Parameters<Searches[K]>) => new Promise<ReturnType<Searches[K]>>((resolve, reject) => {
    if (!worker) {
      const w = worker = spawn()
      w.on('message', ({ id, results, error }: Answer) => {
        const asked = waiting.get(id)
        waiting.delete(id)
        if (error !== undefined) asked?.reject(new Error(error)); else asked?.resolve(results)
      })
      w.on('error', e => console.error('search thread failed', e))
      // what waited on a stopped thread fails (the window offers Try again); the next search starts another
      w.on('exit', () => { if (worker === w) worker = undefined; for (const asked of waiting.values()) asked.reject(new Error('search thread stopped')); waiting.clear() })
      w.unref()
    }
    waiting.set(++last, { resolve, reject })
    worker.postMessage({ id: last, name, args } satisfies Request)
  })
}

export function searchThread(file: string, spawn = () => spawnSearch(file)) {
  return reader(spawn)('palette')
}

export function askThread(file: string): AskThread {
  const read = reader(() => spawnSearch(file))
  return { initial: read('initial'), words: read('words'), filters: read('filters'), narrows: read('narrows'), ranked: read('ranked') }
}

if (!isMainThread && workerData?.search) {
  const read = searches(new Store(workerData.search, { readOnly: true }))
  parentPort!.on('message', ({ id, name, args }: Request) => {
    try { parentPort!.postMessage({ id, results: Reflect.apply(read[name], read, args) } satisfies Answer) }
    catch (e) { parentPort!.postMessage({ id, error: String(e) } satisfies Answer) }
  })
}
