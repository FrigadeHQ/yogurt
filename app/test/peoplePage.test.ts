import { afterEach, expect, it, vi } from 'vitest'
import { Menu } from '@base-ui/react/menu'
import { Popover } from '@base-ui/react/popover'
import { SettingsInfo } from '../src/renderer/src/components/SettingsKit'
import { PeoplePage, directoryError } from '../src/renderer/src/screens/PeoplePage'
import { toasts } from '../src/renderer/src/components/TrashToast'
import { openStore, type Store } from '../src/main/store'
import { applyDirectoryChange } from '../src/main/directoryChanges'
import { DirectoryError, type DirectoryChange } from '../src/shared/directory'
import { LOCALES } from '../src/shared/i18n'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// Headless component callbacks use the real store through a fake IPC boundary.
const hooks = vi.hoisted(() => ({ owner: '', index: 0, values: new Map<string, any[]>(), effects: new Map<string, (() => any)[]>() }))
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useState(initial: any) { const values = hooks.values.get(hooks.owner)!, index = hooks.index++; if (!(index in values)) values[index] = typeof initial === 'function' ? initial() : initial; return [values[index], (next: any) => { values[index] = typeof next === 'function' ? next(values[index]) : next }] },
  useRef(current: unknown) { const values = hooks.values.get(hooks.owner)!; return values[hooks.index++] ??= { current } }, useId: () => hooks.owner,
  useLayoutEffect: (fn: () => any) => { hooks.effects.get(hooks.owner)!.push(fn) },
  useEffect: (fn: () => any) => { hooks.effects.get(hooks.owner)!.push(fn) },
}))
vi.mock('../src/renderer/src/dates', async original => ({ ...await original<typeof import('../src/renderer/src/dates')>(), useDay: () => 'today' }))
vi.mock('../src/renderer/src/components/TrashToast', () => ({ toasts: { add: vi.fn(() => 'toast'), close: vi.fn() } }))
vi.mock('../src/renderer/src/screens/Home', () => ({ MeetingListLoading: () => null, PastCard: () => null }))
const stores: Store[] = []
function nodes(tree: any): any[] { if (Array.isArray(tree)) return tree.flatMap(nodes); return tree && typeof tree === 'object' && tree.props ? [tree, ...nodes(tree.props.children)] : [] }
function inside(owner: string, render: () => any) { hooks.owner = owner; hooks.index = 0; if (!hooks.values.has(owner)) hooks.values.set(owner, []); hooks.effects.set(owner, []); return render() }
const event = (key = '') => ({ key, nativeEvent: { isComposing: false }, preventDefault: vi.fn() })
function setup(start = '/people') {
  const store = openStore(':memory:'); stores.push(store)
  const m = store.createMeeting({ title: 'Planning', startedAt: 100, endedAt: 200, eventId: null, app: null, state: 'done', attendees: [{ name: 'Avery Vale', email: 'avery@cedar.example' }, { name: 'Rowan Moss', email: 'rowan@fern.example' }] })
  const invitation = store.createMeeting({ title: 'Invitation', startedAt: 300, endedAt: null, eventId: 'calendar', app: null, state: 'prepared', attendees: [{ name: 'Invitation Only', email: 'invite@cedar.example' }] })
  const person = store.directory.people()[0], other = store.directory.people()[1]
  let route = start === 'person' ? `/people/${person.id}` : start === 'company' ? `/people/companies/${person.companyId}` : start
  const go = vi.fn((next: string) => { route = next }), open = vi.fn()
  const change = vi.fn(async (input: DirectoryChange) => { try { return { ok: true, value: applyDirectoryChange(store, input) } } catch (e) { return { ok: false, error: (e as DirectoryError).code } } })
  const api = { list: vi.fn(async () => ({ people: store.directory.people(true), companies: store.directory.companies() })),
    person: async (id: string) => { const p = store.directory.person(id); return p ? { ...p, meetings: store.meetingCards({ ids: store.directory.meetingIds('person', p.id), limit: -1 }) } : null },
    company: async (id: string) => { const c = store.directory.company(id); return c ? { ...c, people: store.directory.people().filter(p => p.companyIds.includes(c.id)), meetings: store.meetingCards({ ids: store.directory.meetingIds('company', c.id), limit: -1 }) } : null }, change, onLogo: (_: unknown) => () => {} }
  vi.stubGlobal('window', { yogurt: { directory: api, meetings: { onChange: () => () => {} } } })
  vi.stubGlobal('requestAnimationFrame', (fn: () => void) => { fn(); return 1 }); vi.stubGlobal('document', { getElementById: () => ({ focus: vi.fn(), scrollIntoView: vi.fn() }) })
  const search = vi.fn()
  const render = () => inside('page', () => PeoplePage({ route, go, open, search }))
  const child = (name: string, predicate = (_p: any) => true, parent = render()) => { const node = nodes(parent).find(n => n.type?.name === name && predicate(n.props)); expect(node, name).toBeDefined(); return inside(name + (node.props.kind ?? ''), () => node.type(node.props)) }
  const load = async () => { render(); const cleanup = hooks.effects.get('page')![0](); await new Promise(resolve => setImmediate(resolve)); return cleanup }
  return { render, child, load, go, open, search, store, person, other, m, invitation, change, api }
}
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); hooks.values.clear(); hooks.effects.clear(); stores.splice(0).forEach(s => s.close()) })
it.each([
  ['/people', 'People', 'Filter people'],
  ['/people/companies', 'Companies', 'Filter companies'],
])('labels the directory and filter on %s without tab semantics', async (route, label, filter) => {
  const page = setup(route); await page.load()
  const tree = nodes(page.render()), heading = tree.find(n => n.type === 'h1'), input = tree.find(n => n.type === 'input')
  expect(heading.props.children).toBe(label)
  expect(input.props).toMatchObject({ type: 'search', 'aria-label': filter, placeholder: filter })
  expect(tree.some(n => ['tablist', 'tab', 'tabpanel'].includes(n.props.role))).toBe(false)
  expect(tree.find(n => n.type === 'section').props['aria-labelledby']).toBe(heading.props.id)
  expect(tree.some(n => n.type === 'button' && n.props.children === 'Add company')).toBe(label === 'Companies')
})
it('orders companies by meeting count, breaks ties by recency, and keeps the sort through filtering and navigation', async () => {
  const page = setup('/people/companies')
  const base = page.store.directory.companies()[0]
  const companies = [
    { ...base, id: 'a', name: 'Ash', meetingCount: 0, lastMet: null, peopleCount: 3 },
    { ...base, id: 'b', name: 'Birch', meetingCount: 2, lastMet: 500, peopleCount: 4 },
    { ...base, id: 'c', name: 'Cherry', meetingCount: 10, lastMet: 400, peopleCount: 1 },
    { ...base, id: 'd', name: 'Dogwood', meetingCount: 2, lastMet: 700, peopleCount: 2 },
  ]
  page.api.list.mockResolvedValue({ companies, people: [] })
  await page.load()
  const names = () => nodes(page.render()).filter(n => n.props.className === 'people-row-name').map(n => n.props.children)
  const sort = () => nodes(page.child('DirectorySortMenu'))
  const choose = (index: number, value: string) => sort().filter(n => n.type === Menu.RadioGroup)[index].props.onValueChange(value)
  expect(names()).toEqual(['Cherry', 'Dogwood', 'Birch', 'Ash'])
  expect(companies.map(c => c.id)).toEqual(['a', 'b', 'c', 'd'])
  choose(0, 'peopleCount')
  expect(names()).toEqual(['Birch', 'Ash', 'Dogwood', 'Cherry'])
  choose(0, 'lastMet')
  expect(names()).toEqual(['Dogwood', 'Birch', 'Cherry', 'Ash'])
  choose(1, 'asc')
  expect(names()).toEqual(['Cherry', 'Birch', 'Dogwood', 'Ash'])
  choose(0, 'name')
  expect(names()).toEqual(['Ash', 'Birch', 'Cherry', 'Dogwood'])
  choose(1, 'desc')
  const filter = (value: string) => nodes(page.render()).find(n => n.type === 'input').props.onChange({ target: { value } })
  filter('ch')
  expect(names()).toEqual(['Cherry', 'Birch'])
  filter('')
  page.go('/people'); await page.load()
  expect(sort().some(n => n.props.value === 'peopleCount')).toBe(false)
  expect(sort().find(n => n.type === Menu.RadioGroup).props.value).toBe('meetingCount')
  page.go('/people/companies'); await page.load()
  expect(names()).toEqual(['Dogwood', 'Cherry', 'Birch', 'Ash'])
})
it('keeps You first with a badge and the same row spacing while sorting the rest of People', async () => {
  const page = setup()
  const people = [
    { ...page.person, id: 'a', name: 'Avery', meetingCount: 2 },
    { ...page.other, id: 'z', name: 'Zoe', meetingCount: 12 },
    { ...page.person, id: 'me', name: 'Me', isMe: true, meetingCount: 1 },
  ]
  page.api.list.mockResolvedValue({ companies: [], people })
  await page.load()
  const rows = () => nodes(page.child('PeopleRows'))
  const names = () => rows().filter(n => n.type?.name === 'PersonAvatar').map(n => n.props.person.name)
  expect(names()).toEqual(['Me', 'Zoe', 'Avery'])
  expect(rows().filter(n => n.props.className === 'people-you').map(n => n.props.children)).toEqual(['You'])
  expect(rows().some(n => n.props.className === 'people-self')).toBe(false)
  nodes(page.child('DirectorySortMenu')).find(n => n.type === Menu.RadioGroup).props.onValueChange('name')
  expect(names()).toEqual(['Me', 'Avery', 'Zoe'])
})
it('loads the persistent directory, includes invite-only people, and retains the filter across directory navigation', async () => {
  const page = setup(); await page.load()
  expect(nodes(page.child('PeopleRows')).filter(n => n.type === 'button')).toHaveLength(3)
  nodes(page.render()).find(n => n.type === 'input').props.onChange({ target: { value: 'Cedar' } })
  expect(nodes(page.child('PeopleRows')).filter(n => n.type === 'button')).toHaveLength(2)
  page.go('/people/companies'); await page.load()
  expect(nodes(page.render()).find(n => n.type === 'input').props.value).toBe('Cedar')
  expect(nodes(page.render()).filter(n => n.type === 'button' && n.props.className === 'people-directory-row people-company-row')).toHaveLength(1)
  page.go('/people'); await page.load()
  expect(nodes(page.render()).find(n => n.type === 'input').props.value).toBe('Cedar')
  expect(nodes(page.child('PeopleRows')).filter(n => n.type === 'button')).toHaveLength(2)
})
it.each([
  ['person', '/people', 'People'],
  ['company', '/people/companies', 'Companies'],
  ['/people/missing-person', '/people', 'People'],
  ['/people/companies/missing-company', '/people/companies', 'Companies'],
])('returns from %s to its own directory', async (start, route, label) => {
  const page = setup(start); await page.load()
  const back = nodes(page.render()).find(n => n.props.className === 'people-back ghost-btn')
  expect(back.props.children).toContain(label)
  back.props.onClick()
  expect(page.go).toHaveBeenLastCalledWith(route)
  await page.load()
  expect(nodes(page.render()).find(n => n.type === 'h1').props.children).toBe(label)
})
it('puts the company next to its address without a picker and shows flat dated meetings', async () => {
  const page = setup('person'); await page.load()
  const tree = nodes(page.render()), link = nodes(page.child('Values', p => p.kind === 'email')).find(n => n.props['data-testid'] === 'person-company')
  expect(nodes(link).some(n => n.props.children === 'cedar.example')).toBe(false)
  link.props.onClick(); expect(page.go).toHaveBeenCalledWith(`/people/companies/${page.person.companyId}`)
  expect(tree.filter(n => n.type === Menu.Item).map(n => n.props.children)).toEqual(['Add nickname', 'Merge with…', 'Delete'])
  expect(tree.some(n => n.type === Popover.Trigger)).toBe(false)
  const meetings = inside('meetings', () => { const node = tree.find(n => n.type?.name === 'PersonMeetings'); return node.type(node.props) })
  expect(nodes(meetings).find(n => n.type?.name === 'PastCard').props).toMatchObject({ c: expect.objectContaining({ id: page.m.id }), showDate: true, showFolders: false })
})
it('adds multiple emails inline, links both work companies and filters by either company', async () => {
  const page = setup('person'); await page.load()
  const values = () => nodes(page.child('Values', p => p.kind === 'email'))
  const add = async (email: string) => {
    values().find(n => n.props['aria-label'] === 'Add email').props.onClick()
    values().find(n => n.type === 'input').props.onChange({ target: { value: email } })
    await values().find(n => n.type === 'form').props.onSubmit(event())
    await page.load()
  }
  await add('one@studio.example'); await add('two@gmail.com')
  expect(values().filter(n => n.props['data-testid'] === 'person-company')).toHaveLength(2)
  const studio = page.store.directory.companies().find(c => c.domains.includes('studio.example'))!
  values().filter(n => n.props['data-testid'] === 'person-company')[1].props.onClick()
  expect(page.go).toHaveBeenCalledWith('/people/companies/' + studio.id)
  page.go('/people'); await page.load()
  nodes(page.render()).find(n => n.type === 'input').props.onChange({ target: { value: 'studio' } })
  expect(nodes(page.child('PeopleRows')).filter(n => n.type === 'button')).toHaveLength(1)
})
const nicknameTip = 'Search by nickname, like “Sam” for “Samantha”. If an attendee has no email, Yogurt only uses nicknames that match one person.'
it('hides empty nicknames and opens the inline editor from More, then hides it after removal', async () => {
  const page = setup('person'); await page.load()
  const visible = () => nodes(page.render()).some(n => n.props.kind === 'alias')
  expect(visible()).toBe(false)
  const show = () => nodes(page.render()).find(n => n.type === Menu.Item && n.props.children === 'Add nickname').props.onClick()
  const values = () => nodes(page.child('Values', p => p.kind === 'alias'))
  const help = () => values().find(n => n.type === SettingsInfo)
  const heading = () => values().find(n => n.type === 'h2').props.children
  expect(nodes(page.child('Values', p => p.kind === 'email')).some(n => n.type === SettingsInfo)).toBe(false)
  show()
  expect(heading()).toBe('Nicknames')
  expect(help()?.props.children).toBe(nicknameTip)
  expect(help().props.id).toBeTruthy()
  expect(values().find(n => n.type === 'input').props).toMatchObject({
    'aria-label': 'Nickname', placeholder: 'Nickname', 'aria-describedby': help().props.id,
  })
  values().find(n => n.type === 'form').props.onKeyDown(event('Escape'))
  expect(visible()).toBe(false)
  show()
  values().find(n => n.type === 'input').props.onChange({ target: { value: 'AV' } })
  await values().find(n => n.type === 'form').props.onSubmit(event())
  expect(page.store.directory.person(page.person.id)!.aliases).toEqual(['AV'])
  await page.load()
  expect(heading()).toBe('Nicknames')
  expect(help()?.props.children).toBe(nicknameTip)
  await values().find(n => n.props['aria-label'] === 'Remove AV').props.onClick()
  expect(page.store.directory.person(page.person.id)!.aliases).toEqual([])
  await page.load()
  expect(visible()).toBe(false)
})
it.each(['person', 'company'] as const)('lets either %s stay main, updates the explanation, navigates there and keeps eight-second Undo', async kind => {
  const page = setup(kind); await page.load()
  const first = kind === 'person' ? page.person : page.store.directory.company(page.person.companyId!)!
  const second = kind === 'person' ? page.other : page.store.directory.company(page.other.companyId!)!
  const action = kind === 'person' ? 'merge_people' : 'merge_companies'
  const route = (id: string) => kind === 'person' ? `/people/${id}` : `/people/companies/${id}`
  nodes(page.render()).find(n => n.type === Menu.Item && n.props.children === 'Merge with…').props.onClick()
  const picker = nodes(page.render()).find(n => n.type?.name === 'MergePicker')
  await picker.props.onChoose(second.id)
  expect(page.store.directory.canonical(kind, first.id)).toBe(first.id)
  expect(page.store.directory.canonical(kind, second.id)).toBe(second.id)
  expect(page.change).toHaveBeenLastCalledWith({ action, source: first.id, target: second.id, keep: first.id, preview: true })
  const confirm = () => nodes(page.render()).find(n => n.props.testId === (kind === 'person' ? 'people-merge-confirm' : 'company-merge-confirm'))
  expect(confirm().props).toMatchObject({ role: 'alertdialog', title: 'Merge with…' })
  const choices = () => nodes(confirm()).filter(n => n.props.type === 'radio')
  expect(choices().map(n => n.props.checked)).toEqual([true, false])
  expect(new Set(choices().map(n => n.props.name)).size).toBe(1)
  const group = nodes(confirm()).find(n => n.props.role === 'radiogroup')
  expect(nodes(group).find(n => n.type === 'legend').props).toMatchObject({ id: group.props['aria-labelledby'], children: 'Keep as the main one' })
  for (const choice of [first, second]) {
    const label = nodes(group).find(n => n.type === 'label' && nodes(n).some(n => n.props.value === choice.id))
    expect(nodes(label).map(n => n.props.children)).toEqual(expect.arrayContaining([choice.name, 'emails' in choice ? choice.emails[0] : choice.domains[0], choice.meetingCount === 1 ? '1 meeting' : `${choice.meetingCount} meetings`]))
  }
  const description = () => nodes(confirm()).find(n => n.props.id === group.props['aria-describedby'])
  expect(description().props.role).toBe('status')
  const explanation = (from: string, into: string) => kind === 'person' ? `${from} will be recognized as ${into} from now on. Emails and meetings move to ${into}.` : `Domains, people and meetings move to ${into}. Shared meetings are counted once.`
  expect(description().props.children).toBe(explanation(second.name, first.name))
  choices()[1].props.onChange()
  expect(choices().map(n => n.props.checked)).toEqual([false, true])
  expect(description().props.children).toBe(explanation(first.name, second.name))
  expect(page.change).toHaveBeenCalledTimes(1)
  await nodes(confirm()).find(n => n.type === 'button').props.onClick(); await new Promise(resolve => setImmediate(resolve))
  expect(page.change).toHaveBeenLastCalledWith({ action, source: first.id, target: second.id, keep: second.id, preview: false })
  expect(page.store.directory.canonical(kind, first.id)).toBe(second.id)
  expect(page.go).toHaveBeenLastCalledWith(route(second.id))
  const toast = vi.mocked(toasts.add).mock.lastCall![0]
  expect(toast.title).toBe(`${first.name} merged into ${second.name}`)
  expect(toast.timeout).toBeGreaterThan(0); expect(toast.timeout).toBeLessThanOrEqual(8000)
  await toast.actionProps!.onClick!({} as never)
  expect(page.store.directory.canonical(kind, first.id)).toBe(first.id)
  expect(page.go).toHaveBeenLastCalledWith(route(first.id))
})
it.each([
  { email: [true, false], extra: 1, expected: 1 },
  { email: [true, false], extra: 0, expected: 0 },
  { email: [false, true], extra: -1, expected: 0 },
  { email: [false, true], extra: 0, expected: 1 },
  { email: [true, true], extra: 1, expected: 1 },
  { email: [false, false], extra: 1, expected: 1 },
  { email: [true, true], extra: 0, expected: 0 },
  { email: [false, false], extra: 0, expected: 0 },
  { email: [true, true], extra: -1, expected: 0 },
])('defaults people by more meetings, then sole email, then starting page: $email / $extra', async ({ email, extra, expected }) => {
  const page = setup('person'), people = [page.person, page.other]
  people.forEach((person, index) => { if (!email[index]) page.store.directory.removeEmail(person.id, person.emails[0]) })
  if (extra) page.store.createMeeting({ title: 'Follow-up', startedAt: 400, endedAt: 500, eventId: null, app: null, state: 'done', attendees: [{ name: people[extra > 0 ? 1 : 0].name, email: null }] })
  await page.load()
  nodes(page.render()).find(n => n.type === Menu.Item && n.props.children === 'Merge with…').props.onClick()
  await nodes(page.render()).find(n => n.type?.name === 'MergePicker').props.onChoose(page.other.id)
  const confirm = nodes(page.render()).find(n => n.props.testId === 'people-merge-confirm')
  expect(nodes(confirm).find(n => n.props.type === 'radio' && n.props.checked).props.value).toBe(people[expected].id)
  if (email.some(value => !value)) expect(nodes(confirm).some(n => n.props.children === 'No email addresses')).toBe(true)
  await nodes(confirm).find(n => n.type === 'button').props.onClick(); await new Promise(resolve => setImmediate(resolve))
  expect(page.store.directory.person(people[1 - expected].id)!.id).toBe(people[expected].id)
  expect(page.store.directory.person(people[expected].id)!.aliases).toContain(people[1 - expected].name)
  expect(page.go).toHaveBeenLastCalledWith(`/people/${people[expected].id}`)
})
it.each([-1, 0, 1])('defaults companies by meetings, with ties on the starting page (%s)', async extra => {
  const page = setup('company')
  page.store.trashMeeting(page.invitation.id)
  if (extra) page.store.createMeeting({ title: 'Follow-up', startedAt: 400, endedAt: 500, eventId: null, app: null, state: 'done', attendees: [{ name: extra > 0 ? page.other.name : page.person.name, email: null }] })
  await page.load()
  nodes(page.render()).find(n => n.type === Menu.Item && n.props.children === 'Merge with…').props.onClick()
  await nodes(page.render()).find(n => n.type?.name === 'MergePicker').props.onChoose(page.other.companyId)
  const confirm = nodes(page.render()).find(n => n.props.testId === 'company-merge-confirm')
  const keep = extra > 0 ? page.other.companyId : page.person.companyId
  expect(nodes(confirm).find(n => n.props.type === 'radio' && n.props.checked).props.value).toBe(keep)
  await nodes(confirm).find(n => n.type === 'button').props.onClick(); await new Promise(resolve => setImmediate(resolve))
  expect(page.go).toHaveBeenLastCalledWith(`/people/companies/${keep}`)
})
it('lets a company without a domain be the default when it has more meetings', async () => {
  const page = setup('company'), id = page.store.directory.createCompany('Willow Studio')
  page.store.directory.setCompany(page.other.id, id)
  for (const startedAt of [400, 600]) page.store.createMeeting({ title: 'Follow-up', startedAt, endedAt: startedAt + 100, eventId: null, app: null, state: 'done', attendees: [{ name: page.other.name, email: null }] })
  await page.load()
  nodes(page.render()).find(n => n.type === Menu.Item && n.props.children === 'Merge with…').props.onClick()
  await nodes(page.render()).find(n => n.type?.name === 'MergePicker').props.onChoose(id)
  const confirm = nodes(page.render()).find(n => n.props.testId === 'company-merge-confirm')
  expect(nodes(confirm).find(n => n.props.type === 'radio' && n.props.checked).props.value).toBe(id)
  expect(nodes(confirm).some(n => n.props.children === 'No domains yet')).toBe(true)
})
it('leaves the confirmation and selected main record intact after a failed merge, and cancels without a merge', async () => {
  const page = setup('person'); await page.load()
  nodes(page.render()).find(n => n.type === Menu.Item && n.props.children === 'Merge with…').props.onClick()
  await nodes(page.render()).find(n => n.type?.name === 'MergePicker').props.onChoose(page.other.id)
  const confirm = () => nodes(page.render()).find(n => n.props.testId === 'people-merge-confirm')
  page.change.mockResolvedValueOnce({ ok: false, error: 'missing' })
  await nodes(confirm()).find(n => n.type === 'button').props.onClick(); await new Promise(resolve => setImmediate(resolve))
  expect(nodes(confirm()).find(n => n.props.type === 'radio' && n.props.checked).props.value).toBe(page.person.id)
  expect(page.store.directory.people()).toHaveLength(3)
  expect(page.go).not.toHaveBeenCalled()
  confirm().props.onCancel()
  expect(confirm()).toBeUndefined()
  expect(page.change).toHaveBeenCalledTimes(2)
  expect(directoryError('email-taken')).toContain('Merge with…')
  expect(directoryError('domain-taken')).toContain('Merge with…')
})
it('leaves the edited title open after a refused save and keeps the error visible', async () => {
  const page = setup('person'); await page.load()
  const title = () => nodes(page.child('EntityTitle'))
  title().find(n => n.type === 'button').props.onClick()
  title().find(n => n.type === 'input').props.onChange({ target: { value: 'x'.repeat(201) } })
  await title().find(n => n.type === 'input').props.onKeyDown(event('Enter')); await new Promise(resolve => setImmediate(resolve))
  expect(title().find(n => n.type === 'input').props.value).toHaveLength(201)
  expect(vi.mocked(toasts.add).mock.lastCall![0]).toMatchObject({ type: 'error' })
  expect(page.store.directory.person(page.person.id)!.name).toBe(page.person.name)
})
it('shows a retry on read failure and discards a superseded route read', async () => {
  const page = setup(); page.api.list.mockRejectedValueOnce(new Error('read failed')); await page.load()
  expect(nodes(page.render()).some(n => n.props.testId === 'people-list-error')).toBe(true)
  const cleanup = await page.load(); cleanup()
  page.go(`/people/${page.person.id}`); await page.load()
  expect(nodes(page.render()).find(n => n.type?.name === 'EntityTitle').props.name).toBe(page.person.name)
})
it('translates directory copy in every locale and keeps English count forms', () => {
  for (const locale of LOCALES) {
    const table = JSON.parse(readFileSync(join(__dirname, `../src/shared/locales/${locale.id}.json`), 'utf8'))
    for (const key of ['No people yet', 'Companies', 'Filter people', 'Filter companies', 'Add nickname', 'Nicknames', 'Nickname', nicknameTip, 'The Undo period has ended.', 'Merge with…', 'Merge {name} with…', 'Keep as the main one', '{source} will be recognized as {target} from now on. Emails and meetings move to {target}.', 'Domains, people and meetings move to {target}. Shared meetings are counted once.', 'This email belongs to another person. Use Merge with… to combine them.', 'This domain belongs to another company. Choose that company or use Merge with… to combine them.']) {
      expect(table[key]).toBeTypeOf('string'); if (locale.id !== 'en') expect(table[key]).not.toBe(key)
      expect([...table[key].matchAll(/\{\w+\}/g)].map(m => m[0]).sort()).toEqual([...key.matchAll(/\{\w+\}/g)].map(m => m[0]).sort())
    }
    expect(table['{count} people']).toBeDefined()
    expect(table['People and companies']).toBeUndefined()
    expect(table['Filter people or companies']).toBeUndefined()
  }
})

it.each(['person', 'company'] as const)('confirms %s deletion without options, navigates to the list and restores with eight-second Undo', async kind => {
  const page = setup(kind); await page.load()
  const id = kind === 'person' ? page.person.id : page.person.companyId!, action = kind === 'person' ? 'delete_person' : 'delete_company'
  const before = page.store.db.prepare('SELECT * FROM meetings ORDER BY id').all()
  const menu = nodes(page.render()).find(n => n.type === Menu.Item && n.props.children === 'Delete')
  menu.props.onClick(); await new Promise(resolve => setImmediate(resolve))
  expect(page.change).toHaveBeenLastCalledWith({ action, id, preview: true })
  expect(page.store.directory.canonical(kind, id)).toBe(id)
  const confirm = () => nodes(page.render()).find(n => n.props.testId === (kind === 'person' ? 'people-delete-confirm' : 'company-delete-confirm'))
  expect(confirm().props).toMatchObject({ role: 'alertdialog', title: kind === 'person' ? `Remove ${page.person.name} from People?` : 'Delete Cedar?',
    description: kind === 'person' ? "Past meetings stay unchanged. If you meet again, they can reappear in People." : 'People keep their meetings and are removed from this company.' })
  expect(nodes(confirm()).some(n => n.type === 'input')).toBe(false)
  expect(nodes(confirm()).some(n => n.props['data-dialog-cancel'])).toBe(true)
  await nodes(confirm()).find(n => n.type === 'button' && n.props.children === 'Delete').props.onClick()
  await new Promise(resolve => setImmediate(resolve))
  expect(page.store.directory.canonical(kind, id)).toBeNull()
  expect(page.store.db.prepare('SELECT * FROM meetings ORDER BY id').all()).toEqual(before)
  expect(page.go).toHaveBeenLastCalledWith(kind === 'person' ? '/people' : '/people/companies')
  const toast = vi.mocked(toasts.add).mock.lastCall![0]
  expect(toast.timeout).toBeGreaterThan(0); expect(toast.timeout).toBeLessThanOrEqual(8000)
  expect(toast.actionProps!.children).toBe('Undo')
  await toast.actionProps!.onClick!({} as never)
  expect(page.go).toHaveBeenLastCalledWith(kind === 'person' ? `/people/${id}` : `/people/companies/${id}`)
  expect(page.store.directory.canonical(kind, id)).toBe(id)
  expect(page.store.db.prepare('SELECT * FROM meetings ORDER BY id').all()).toEqual(before)
})

it('cancels deletion without a write, keeps failed confirmations open and hides Delete for self', async () => {
  const page = setup('person'); await page.load()
  const show = async () => { nodes(page.render()).find(n => n.type === Menu.Item && n.props.children === 'Delete').props.onClick(); await new Promise(resolve => setImmediate(resolve)) }
  const confirm = () => nodes(page.render()).find(n => n.props.testId === 'people-delete-confirm')
  await show(); confirm().props.onCancel()
  expect(confirm()).toBeUndefined(); expect(page.change).toHaveBeenCalledTimes(1)
  await show()
  page.change.mockResolvedValueOnce({ ok: false, error: 'missing' })
  nodes(confirm()).find(n => n.type === 'button').props.onClick(); await new Promise(resolve => setImmediate(resolve))
  expect(confirm()).toBeDefined(); expect(page.go).not.toHaveBeenCalled()
  expect(page.store.directory.person(page.person.id)).toBeDefined()
  expect(vi.mocked(toasts.add).mock.lastCall![0].type).toBe('error')
  confirm().props.onCancel()
  page.store.db.prepare('UPDATE directory_people SET is_me = 1 WHERE id = ?').run(page.person.id)
  await page.load()
  expect(nodes(page.render()).filter(n => n.type === Menu.Item).map(n => n.props.children)).toEqual(['Add nickname', 'Merge with…'])
})

function companyView(page: ReturnType<typeof setup>) {
  const view = () => page.child('CompanyTabs')
  const tree = () => nodes(view())
  const tab = (name: string) => tree().find(n => n.props['data-testid'] === 'company-tab-' + name)
  const members = () => nodes(page.child('PeopleRows', undefined, view()))
  return { view, tree, tab, members }
}

it('starts on company meetings and connects each keyboard tab to its panel', async () => {
  const page = setup('company'); await page.load()
  const { tree, tab } = companyView(page)
  const list = () => tree().find(n => n.props.role === 'tablist')
  const active = (id: string) => {
    const selected = tab(id).props
    expect(selected).toMatchObject({ 'aria-selected': true, tabIndex: 0 })
    expect(tree().find(n => n.props.id === selected['aria-controls']).props).toMatchObject({ role: 'tabpanel', 'aria-labelledby': selected.id, hidden: false })
    expect(tree().filter(n => n.props.role === 'tab' && n.props.tabIndex === 0)).toHaveLength(1)
  }
  active('meetings')
  expect(tree().some(n => n.type?.name === 'PersonMeetings')).toBe(true)
  expect(tree().some(n => n.type?.name === 'PeopleRows')).toBe(false)
  const key = (key: string) => list().props.onKeyDown({ ...event(key), stopPropagation: vi.fn() })
  key('ArrowRight'); active('people')
  expect(tree().some(n => n.props['data-testid'] === 'profile-search-meetings')).toBe(false)
  key('Home'); active('meetings')
  key('End'); active('people')
  key('ArrowLeft'); active('meetings')
})

it('filters by name, alias and company address and keeps other companies and personal addresses off the roster', async () => {
  const page = setup('company')
  const id = page.person.id
  page.store.directory.addEmail(id, 'a@another.example')
  page.store.directory.addEmail(id, 'a@gmail.com')
  page.store.directory.addAlias(id, 'Scout')
  page.store.db.prepare('UPDATE directory_people SET is_me = 1 WHERE id = ?').run(id)
  await page.load()
  const { tree, tab, members } = companyView(page)
  tab('people').props.onClick()
  const rows = () => members().filter(n => n.type === 'button')
  const content = members().map(n => n.props.children)
  expect(content).toContain('You')
  expect(content).toContain('avery@cedar.example')
  expect(content).not.toContain('a@another.example')
  expect(content).not.toContain('a@gmail.com')
  expect(members().some(n => n.type?.name === 'CompanyAvatar' || n.props.className === 'people-self')).toBe(false)
  tree().find(n => n.props['data-testid'] === 'company-filter-open').props.onClick()
  const filter = (value: string) => tree().find(n => n.type === 'input').props.onChange({ target: { value } })
  for (const query of ['Avery', 'scout', 'AVERY@CEDAR']) { filter(query); expect(rows()).toHaveLength(1) }
  filter('another.example')
  expect(tree().some(n => n.props.role === 'status')).toBe(true)
  filter('Scout')
  rows()[0].props.onClick()
  expect(page.go).toHaveBeenLastCalledWith('/people/' + id)
})

it('manages domains from the header and keeps the current domain when an add fails', async () => {
  const page = setup('company'); await page.load()
  const domain = () => nodes(page.child('CompanyDomains'))
  const get = (testId: string) => domain().find(n => n.props['data-testid'] === testId)
  expect(domain().some(n => n.type === 'input')).toBe(false)
  get('company-domains').props.onClick()
  const add = async (value: string) => {
    domain().find(n => n.type === 'input').props.onChange({ target: { value } })
    await domain().find(n => n.type === 'form').props.onSubmit(event())
  }
  expect(domain().find(n => n.props['aria-label'] === 'Keep at least one domain').props.disabled).toBe(true)
  await add('fern.example')
  expect(domain().find(n => n.props.role === 'alert').props.children).toBe(directoryError('domain-taken'))
  await add('cedar.studio'); await page.load()
  expect(page.store.directory.company(page.person.companyId!)!.domains).toContain('cedar.studio')
  await domain().find(n => n.props['aria-label'] === 'Remove cedar.studio').props.onClick()
  await page.load()
  expect(page.store.directory.company(page.person.companyId!)!.domains).toEqual(['cedar.example'])
})

it('keeps an invitee with a saved email on the company page when their meetings are trashed', async () => {
  const page = setup('company'); await page.load()
  const { tab, members } = companyView(page)
  tab('people').props.onClick()
  expect(members().some(n => n.props.children === 'Invitation Only')).toBe(true)
  page.store.trashMeeting(page.invitation.id); await page.load()
  expect(members().some(n => n.props.children === 'Invitation Only')).toBe(true)
})

it('shows No meetings yet for a retained person after attendee removal, and confirms profile removal without a meeting count', async () => {
  const page = setup('person'); await page.load()
  page.store.updateMeeting(page.m.id, { attendees: [page.m.attendees[1]], keepAttendees: true })
  await page.load()
  expect(nodes(page.child('PersonMeetings')).some(n => n.props.children === 'No meetings yet')).toBe(true)
  nodes(page.render()).find(n => n.type === Menu.Item && n.props.children === 'Delete').props.onClick()
  await new Promise(resolve => setImmediate(resolve))
  const confirm = nodes(page.render()).find(n => n.props.testId === 'people-delete-confirm')
  expect(confirm.props.title).toBe(`Remove ${page.person.name} from People?`)
  page.go('/people'); await page.load()
  expect(nodes(page.child('PeopleRows')).some(n => n.props.children === page.person.name)).toBe(true)
})

it('translates deletion and invited detail in all 32 locales, including placeholders', () => {
  const keys = ['Delete {name}?', "Past meetings stay unchanged. If you meet again, they can reappear in People.", 'People keep their meetings and are removed from this company.', '{name} deleted', 'Invited', 'Remove {name} from People?']
  for (const locale of LOCALES) {
    const table = JSON.parse(readFileSync(join(__dirname, `../src/shared/locales/${locale.id}.json`), 'utf8'))
    for (const key of keys) {
      const entry = table[key]
      expect(entry).toBeDefined()
      for (const value of (typeof entry === 'string' ? [entry] : Object.values(entry)) as string[]) {
        expect(value.trim()).not.toBe('')
        if (locale.id !== 'en') expect(value).not.toBe(key)
        expect([...new Set(value.match(/\{\w+\}/g))].sort()).toEqual([...new Set(key.match(/\{\w+\}/g))].sort())
      }
    }
  }
})

it('updates the company header as soon as its logo arrives without reloading meetings', async () => {
  const page = setup('company')
  let notify!: (id: string, picture: string) => void
  const off = vi.fn()
  Object.assign(page.api, { onLogo: (fn: typeof notify) => { notify = fn; return off } })
  const cleanup = await page.load()
  const avatar = () => nodes(page.render()).find(n => n.type?.name === 'CompanyAvatar').props.company
  expect(avatar().picture).toBeNull()
  notify(avatar().id, 'local-logo')
  expect(avatar().picture).toBe('local-logo')
  expect(page.api.list).toHaveBeenCalledTimes(1)
  cleanup()
  expect(off).toHaveBeenCalledOnce()
})

it('offers upload on a blank company and replace and remove on an existing company logo', async () => {
  const page = setup('company'), setLogo = vi.fn(async () => true)
  Object.assign(page.api, { setLogo })
  await page.load()
  const item = (text: string) => nodes(page.render()).find(n => n.type === Menu.Item && n.props.children === text)
  expect(item('Upload logo…')).toBeDefined()
  const input = () => nodes(page.render()).find(n => n.props['data-testid'] === 'company-logo-input')
  await input().props.onChange({ currentTarget: { files: [] } })
  expect(setLogo).not.toHaveBeenCalled()
  const file = new File(['test'], 'logo.png')
  await input().props.onChange({ currentTarget: { files: [file] } })
  expect(setLogo).toHaveBeenCalledWith(page.person.companyId, new Uint8Array(await file.arrayBuffer()))
  page.store.directory.setCompanyLogo(page.person.companyId!, 'data:image/png;base64,iVBORw0KGgoAAA==')
  await page.load()
  expect(item('Replace logo…')).toBeDefined()
  await item('Remove logo').props.onClick()
  expect(setLogo).toHaveBeenLastCalledWith(page.person.companyId, null)
})

it.each(['person', 'company'])('opens Search meetings with the %s profile selected', async kind => {
  const page = setup(kind)
  await page.load()
  const button = nodes(kind === 'company' ? page.child('CompanyTabs') : page.render()).find(node => node.props['data-testid'] === 'profile-search-meetings')
  button.props.onClick()
  expect(page.search).toHaveBeenCalledExactlyOnceWith(kind === 'company'
    ? { text: '', companies: [page.person.companyId] }
    : { text: '', people: [{ personId: page.person.id, name: page.person.name, email: page.person.emails[0] }] })
})
