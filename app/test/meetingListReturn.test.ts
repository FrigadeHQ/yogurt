import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { usePastNotes } from '../src/renderer/src/screens/Home'
import type { RailRow } from '../src/shared/meetingRail'
import type { MeetingCard } from '../src/shared/types'

// One mounted list at a time: its state, refs and effects in call order. Leaving the page drops them all.
const hooks = vi.hoisted(() => ({ values: [] as unknown[], refs: [] as { current: unknown }[], callbacks: [] as { value: unknown; deps: unknown[] }[], effects: [] as { run: () => void | (() => void); deps?: unknown[]; cleanup?: () => void; pending: boolean }[], state: 0, ref: 0, callback: 0, effect: 0 }))
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useState: (initial: unknown) => {
    const i = hooks.state++
    if (!(i in hooks.values)) hooks.values[i] = typeof initial === 'function' ? initial() : initial
    return [hooks.values[i], (next: unknown) => { hooks.values[i] = typeof next === 'function' ? next(hooks.values[i]) : next }]
  },
  useRef: (initial: unknown) => hooks.refs[hooks.ref++] ?? (hooks.refs[hooks.ref - 1] = { current: initial }),
  useCallback: (value: unknown, deps: unknown[]) => { const i = hooks.callback++, prev = hooks.callbacks[i]; if (!prev || deps.some((d, n) => d !== prev.deps[n])) hooks.callbacks[i] = { value, deps }; return hooks.callbacks[i].value },
  useLayoutEffect: () => {},
  useEffect: (run: () => void | (() => void), deps?: unknown[]) => {
    const i = hooks.effect++, prev = hooks.effects[i]
    hooks.effects[i] = { run, deps, cleanup: prev?.cleanup, pending: !prev || !deps || deps.some((d, n) => d !== prev.deps?.[n]) }
  },
}))
// The scroll position is put back in the render where the hook is first told the rows are there.
const scroll = vi.hoisted(() => ({ ready: [] as [string, boolean][], animate: () => {} }))
vi.mock('../src/renderer/src/meetingRowMotion', async original => ({ ...await original<typeof import('../src/renderer/src/meetingRowMotion')>(), useMeetingRowMotion: () => scroll.animate }))
vi.mock('../src/renderer/src/useScrollMemory', () => ({ useScrollMemory: (key: string, ready: boolean) => { scroll.ready.push([key, ready]); return { current: null } } }))

const card = (id: string, title: string, startedAt: number) => ({ id, title, state: 'done', startedAt, attendees: [] }) as unknown as MeetingCard
const cards = vi.fn<(o: { folder?: string }) => Promise<MeetingCard[]>>(), rail = vi.fn<() => Promise<RailRow[]>>()
const settle = async () => { for (let n = 0; n < 30; n++) await Promise.resolve() }
function render(folder?: string) {
  hooks.state = 0; hooks.ref = 0; hooks.callback = 0; hooks.effect = 0
  const past = usePastNotes(folder)
  for (const effect of hooks.effects) if (effect.pending) { effect.cleanup?.(); effect.cleanup = effect.run() || undefined; effect.pending = false }
  return past
}
/** Read a list to the end, as a person who opened the page and looked at it. */
async function open(folder?: string) { render(folder); await settle(); return render(folder) }
function leave() {
  hooks.effects.forEach(e => e.cleanup?.())
  hooks.values = []; hooks.refs = []; hooks.callbacks = []; hooks.effects = []; scroll.ready = []
}
beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('window', { yogurt: { meetings: { cards, rail, onChange: () => vi.fn() }, folders: { onChange: () => vi.fn() } } })
})
afterEach(() => { leave(); vi.unstubAllGlobals() })

it('shows the last Meetings list on the first render when the page is opened again, then updates it in place', async () => {
  const library = [card('b', 'Planning', 2), card('a', 'Review', 1)]
  const order: RailRow[] = library.map(c => ({ id: c.id, at: c.startedAt, title: c.title, summary: '' }))
  cards.mockResolvedValue(library); rail.mockResolvedValue(order)
  // The first load after launch has nothing to show yet: the placeholder is for this.
  expect(render().cards).toBeUndefined()
  expect(scroll.ready.at(-1)).toEqual(['meetings', false])
  await settle()
  expect(render().cards).toEqual(library)
  leave()

  // Coming back, the read is still on its way.
  let answer!: (cards: MeetingCard[]) => void
  cards.mockImplementationOnce(() => new Promise(resolve => { answer = resolve }))
  const renamed = [card('c', 'Recorded meanwhile', 3), card('b', 'Planning, renamed', 2), card('a', 'Review', 1)]
  rail.mockResolvedValueOnce(renamed.map(c => ({ id: c.id, at: c.startedAt, title: c.title, summary: '' })))
  const back = render()
  expect(back.cards).toEqual(library)
  expect(back.rows).toEqual(order)
  expect(back.failed).toBe(false)
  // The rows are there in the same render, so the remembered position applies to them and nothing waits hidden.
  expect(scroll.ready).toEqual([['meetings', true]])
  await settle()
  expect(render().cards).toEqual(library)

  answer(renamed); await settle()
  const fresh = render()
  expect(fresh.cards?.map(c => c.title)).toEqual(['Recorded meanwhile', 'Planning, renamed', 'Review'])
  expect(fresh.rows?.map(row => row.id)).toEqual(['c', 'b', 'a'])
})

it('keeps the last list when the read on coming back fails, so there is something to retry from', async () => {
  const filed = [card('f', 'Filed', 1)]
  cards.mockResolvedValue(filed)
  expect((await open('kept')).cards).toEqual(filed)
  leave()
  cards.mockRejectedValueOnce(new Error('unavailable'))
  expect(render('kept').cards).toEqual(filed)
  await settle()
  expect(render('kept')).toMatchObject({ cards: filed, failed: true })
})

it('keeps one last list per folder, and a folder not opened before starts with nothing to show', async () => {
  const one = [card('one', 'First folder', 1)], two = [card('two', 'Second folder', 2)]
  cards.mockImplementation(async o => o.folder === 'first' ? one : two)
  expect(render('first').cards).toBeUndefined()
  await settle(); render('first'); leave()
  expect(render('second').cards).toBeUndefined()
  await settle(); render('second'); leave()
  cards.mockImplementation(() => new Promise(() => {}))
  expect(render('first').cards).toEqual(one)
  leave()
  expect(render('second').cards).toEqual(two)
  leave()
  expect(render('third').cards).toBeUndefined()
})

it('comes back to an empty folder as empty, not as loading', async () => {
  cards.mockResolvedValue([])
  expect((await open('empty')).cards).toEqual([])
  leave()
  cards.mockImplementation(() => new Promise(() => {}))
  expect(render('empty').cards).toEqual([])
})
