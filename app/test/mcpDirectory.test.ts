import { describe, expect, it } from 'vitest'
import { setup, call, json } from './mcpRig'
import { directoryReadTools, directoryWriteTools } from '../src/main/mcp/directory'
import { applyDirectoryChange } from '../src/main/directoryChanges'

const snapshot = (s: ReturnType<typeof setup>['store']) => ['directory_people', 'person_emails', 'person_aliases', 'companies', 'company_domains', 'meeting_people'].map(table => s.db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all())
const person = (s: ReturnType<typeof setup>['store']) => s.directory.people().find(p => !p.isMe)!

describe('directory MCP reads', () => {
  it('uses attendee membership for every person/company read, person search filter and delete preview after removal', async () => {
    const { mcp, store } = setup({ changes: true })
    const room = { name: 'Room (Willow, 2)', email: null }
    const m = store.createMeeting({ title: 'Willow planning', startedAt: 100, endedAt: 200, eventId: 'calendar', app: null, state: 'done', attendees: [room] })
    const p = store.directory.people().find(p => p.name === room.name)!
    const company = store.directory.createCompany('Willow Studio')
    store.directory.setCompany(p.id, company)
    store.addSegments([{ meetingId: m.id, track: 'them', speaker: room.name, text: 'Willow planning.', startMs: 0, endMs: 10 }])
    expect((await json(mcp, 'get_person', { id: p.id })).meeting_count).toBe(1)
    await json(mcp, 'set_attendees', { id: m.id, attendees: [] })
    store.directory.observeSpeakers(m.id, store.segments(m.id))
    const before = snapshot(store)
    expect(await json(mcp, 'get_person', { id: p.id })).toMatchObject({ meetings: [], meeting_count: 0, last_met: null, listed: true })
    expect((await json(mcp, 'list_people')).find((p: any) => p.name === room.name)).toMatchObject({ meeting_count: 0, last_met: null })
    expect(await json(mcp, 'get_company', { id: company })).toMatchObject({ meetings: [], meeting_count: 0, people_count: 1 })
    expect((await json(mcp, 'list_companies')).find((c: any) => c.id === company)).toMatchObject({ meeting_count: 0, people_count: 1 })
    for (const person of [p.id, p.name]) {
      expect(await json(mcp, 'list_meetings', { person })).toEqual([])
      expect(await json(mcp, 'search', { query: 'Willow', person })).toEqual([])
    }
    expect(await json(mcp, 'delete_person', { id: p.id, preview: true })).toMatchObject({ preview: { meetings: [], linkedMeetings: [] } })
    expect(snapshot(store)).toEqual(before)
    store.directory.setCompany(p.id, null)
    expect((await json(mcp, 'list_people')).some((entry: any) => entry.id === p.id)).toBe(false)
  })
  it('provides all four reads with writes disabled, supports IDs, and includes invitees and excludes trash from People', async () => {
    const { mcp, store, older } = setup({ changes: false }), p = person(store)
    const before = snapshot(store)
    expect(await json(mcp, 'list_people')).toEqual(expect.arrayContaining([expect.objectContaining({ id: p.id, name: p.name, email: p.emails[0], emails: p.emails, aliases: [], is_me: false, meeting_count: 1, last_met: expect.any(String), company: expect.objectContaining({ id: p.companyId }) })]))
    expect((await json(mcp, 'get_person', { id: p.id })).meetings.map((m: any) => m.id)).toEqual([older.id])
    expect((await json(mcp, 'list_companies'))[0]).toMatchObject({ id: p.companyId, domains: ['acme.com'] })
    expect((await json(mcp, 'get_company', { id: p.companyId })).people.map((p: any) => p.id)).toContain(p.id)
    expect((await json(mcp, 'list_meetings', { person: p.id })).map((m: any) => m.id)).toEqual([older.id])
    expect((await json(mcp, 'search', { query: 'travel', person: p.id })).map((m: any) => m.meeting_id)).toEqual([older.id])
    expect(snapshot(store)).toEqual(before)
    store.createMeeting({ title: 'Future', startedAt: 1, endedAt: 2, app: null, eventId: 'future', state: 'prepared', attendees: [{ name: 'Invitee', email: 'guest@cedar.example' }] })
    expect((await json(mcp, 'list_people')).some((p: any) => p.name === 'Invitee')).toBe(true)
    for (const include_invited of [true, false]) expect((await json(mcp, 'list_people', { include_invited })).some((p: any) => p.name === 'Invitee')).toBe(true)
    store.trashMeeting(older.id)
    expect((await json(mcp, 'get_person', { id: p.id })).meetings).toEqual([])
  })
  it.each(directoryReadTools.map(t => t.name))('%s refuses malformed arguments', async name => {
    const { mcp, store } = setup(), before = snapshot(store)
    const args = name.startsWith('get_') ? { id: 123 } : { limit: 'all' }
    expect(await call(mcp, name, args)).toMatchObject({ isError: true })
    expect(snapshot(store)).toEqual(before)
  })
})

describe('directory MCP writes', () => {
  it.each(directoryWriteTools.map(t => t.name))('%s is refused while changes are off and never changes the store', async name => {
    const { mcp, store } = setup({ changes: false }), p = person(store), before = snapshot(store)
    expect(await call(mcp, name, { id: p.id, name: 'New name', email: 'new@cedar.example', alias: 'Alias', domain: 'cedar.example', company_id: null, source: p.id, target: p.id, keep: p.id, preview: true, token: 'invalid' })).toMatchObject({ isError: true, text: expect.stringContaining('Let AI apps make changes') })
    expect(snapshot(store)).toEqual(before)
  })
  it.each(directoryWriteTools.map(t => t.name))('%s refuses invalid input atomically with changes enabled', async name => {
    const { mcp, store } = setup({ changes: true }), before = snapshot(store)
    expect(await call(mcp, name, { id: {}, name: [], email: 123, alias: false, domain: [], source: null, target: 3, preview: 'yes', token: {} })).toMatchObject({ isError: true })
    expect(snapshot(store)).toEqual(before)
  })
  it('renames and fully edits identities through the same mutation function as IPC, including removals and refusals', async () => {
    const { mcp, store, calls } = setup({ changes: true }), p = person(store)
    await json(mcp, 'rename_person', { id: p.id, name: 'Avery Vale' })
    await json(mcp, 'add_person_email', { id: p.id, email: ' AVERY@CEDAR.EXAMPLE ' })
    await json(mcp, 'add_person_alias', { id: p.id, alias: ' AV ' })
    expect(store.directory.person(p.id)).toMatchObject({ name: 'Avery Vale', emails: ['ann@acme.com', 'avery@cedar.example'], aliases: ['AV'] })
    const viaIpc = applyDirectoryChange(store, { action: 'rename_person', id: p.id, name: 'Avery Vale' })
    expect(viaIpc).toEqual({ id: p.id })
    await json(mcp, 'remove_person_email', { id: p.id, email: 'avery@cedar.example' })
    await json(mcp, 'remove_person_alias', { id: p.id, alias: 'av' })
    expect(store.directory.person(p.id)).toMatchObject({ emails: ['ann@acme.com'], aliases: [] })
    expect(await call(mcp, 'add_person_email', { id: p.id, email: 'invalid' })).toMatchObject({ isError: true })
    expect(await call(mcp, 'rename_person', { id: p.id, name: 'x'.repeat(201) })).toMatchObject({ isError: true })
    expect(await call(mcp, 'add_person_alias', { id: p.id, alias: ' ' })).toMatchObject({ isError: true })
    expect(calls.filter(c => c[0] === 'changed')).toHaveLength(5)
  })
  it('creates, renames and fully edits companies without silently moving people', async () => {
    const { mcp, store } = setup({ changes: true }), p = person(store)
    const c = await json(mcp, 'create_company', { name: 'Cedar' })
    await json(mcp, 'rename_company', { id: c.id, name: 'Cedar Studio' })
    await json(mcp, 'add_company_domain', { id: c.id, domain: 'CEDAR.EXAMPLE' })
    expect(store.directory.person(p.id)!.companyId).toBe(p.companyId)
    expect(await call(mcp, 'add_company_domain', { id: c.id, domain: 'acme.com' })).toMatchObject({ isError: true, text: expect.stringContaining('another company') })
    expect(await call(mcp, 'add_company_domain', { id: c.id, domain: 'gmail.com' })).toMatchObject({ isError: true })
    expect(await call(mcp, 'remove_company_domain', { id: p.companyId, domain: 'acme.com' })).toMatchObject({ isError: true, text: expect.stringContaining('retain at least one') })
    await json(mcp, 'remove_company_domain', { id: c.id, domain: 'cedar.example' })
    await json(mcp, 'set_person_company', { id: p.id, company_id: c.id })
    expect(store.directory.person(p.id)!.companyId).toBe(c.id)
    await json(mcp, 'set_person_company', { id: p.id, name: 'New studio' })
    expect(store.directory.company(store.directory.person(p.id)!.companyId!)!.name).toBe('New studio')
    await json(mcp, 'set_person_company', { id: p.id, company_id: null })
    expect(store.directory.person(p.id)!.companyId).toBeNull()
    const before = snapshot(store)
    expect(await call(mcp, 'set_person_company', { id: p.id, company_id: c.id, name: 'Not created' })).toMatchObject({ isError: true })
    expect(snapshot(store)).toEqual(before)
  })
  it.each([['people', false], ['people', true], ['companies', false], ['companies', true]] as const)('previews, confirms and undoes a %s merge, keeping the first: %s', async (kind, keepFirst) => {
    const { mcp, store, older, calls } = setup({ changes: true }), p = person(store)
    const m = store.createMeeting({ title: 'Another meeting', startedAt: 100, endedAt: 200, eventId: null, app: null, state: 'done', attendees: [{ name: 'AV', email: 'alias@cedar.example' }] })
    const other = store.directory.people(true).find(p => p.emails.includes('alias@cedar.example'))!
    const source = kind === 'people' ? other.id : other.companyId!, target = kind === 'people' ? p.id : p.companyId!, keep = keepFirst ? source : target, moved = keepFirst ? target : source
    const before = snapshot(store), called = calls.length
    const preview = await json(mcp, `merge_${kind}`, { source, target, keep, preview: true })
    expect(preview.preview).toMatchObject({ source: { id: moved }, target: { id: keep }, meetings: [keepFirst ? older.id : m.id] }); expect(preview.undo).toBeUndefined()
    expect(snapshot(store)).toEqual(before); expect(calls).toHaveLength(called)
    expect(await call(mcp, `merge_${kind}`, { source, target, keep })).toMatchObject({ isError: true })
    const result = await json(mcp, `merge_${kind}`, { source, target, keep, preview: false })
    expect(result.id).toBe(keep)
    expect(result.preview).toEqual(preview.preview)
    expect(store.directory.canonical(kind === 'people' ? 'person' : 'company', moved)).toBe(keep)
    expect(result.undo.expiresAt).toBeGreaterThan(Date.now())
    if (kind === 'people') {
      expect(store.directory.person(keep)!.aliases).toContain(keepFirst ? p.name : 'AV')
      expect((await json(mcp, 'list_meetings', { person: source })).map((m: any) => m.id)).toEqual([older.id, m.id])
      expect((await json(mcp, 'list_meetings', { person: 'alias@cedar.example' })).map((m: any) => m.id)).toEqual([older.id, m.id])
    }
    await json(mcp, 'undo_directory_merge', { token: result.undo.token })
    expect(store.directory.canonical(kind === 'people' ? 'person' : 'company', source)).toBe(source)
    expect(await call(mcp, 'undo_directory_merge', { token: result.undo.token })).toMatchObject({ isError: true })
  })
  it.each(['people', 'companies'] as const)('%s requires keep to be one of the pair for previews and writes', async kind => {
    const { mcp, store, calls } = setup({ changes: true }), p = person(store)
    store.createMeeting({ title: 'Pair', startedAt: 100, endedAt: 200, eventId: null, app: null, state: 'done', attendees: [{ name: 'River Finch', email: 'river@birch.example' }] })
    const other = store.directory.people().find(p => p.emails.includes('river@birch.example'))!
    const source = kind === 'people' ? p.id : p.companyId!, target = kind === 'people' ? other.id : other.companyId!
    const before = snapshot(store), called = calls.length
    for (const preview of [true, false]) {
      for (const keep of [undefined, null, {}, 123, '', ' ', 'missing-id', 'x'.repeat(65), 'bad/id']) {
        expect(await call(mcp, `merge_${kind}`, { source, target, keep, preview })).toMatchObject({ isError: true })
      }
      expect(await call(mcp, `merge_${kind}`, { source, target: source, keep: source, preview })).toMatchObject({ isError: true })
    }
    expect(snapshot(store)).toEqual(before); expect(calls).toHaveLength(called)
    const schema = directoryWriteTools.find(tool => tool.name === `merge_${kind}`)!.inputSchema
    expect(schema).toMatchObject({ required: ['source', 'target', 'keep', 'preview'], properties: { keep: { type: 'string', maxLength: 64 } } })
  })
})

it.each(['person', 'company'] as const)('MCP previews, deletes and undoes a %s through the shared mutation', async kind => {
  const { mcp, store, calls } = setup({ changes: true }), p = person(store), id = kind === 'person' ? p.id : p.companyId!
  const before = snapshot(store), meetings = store.db.prepare('SELECT * FROM meetings ORDER BY id').all(), called = calls.length
  const name = `delete_${kind}`, tool = directoryWriteTools.find(t => t.name === name)!
  expect(tool.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true })
  expect(tool.inputSchema).toMatchObject({ required: ['id', 'preview'], additionalProperties: false })
  for (const preview of [undefined, null, 'true']) expect(await call(mcp, name, { id, preview })).toMatchObject({ isError: true })
  const preview = await json(mcp, name, { id, preview: true })
  expect(preview.preview).toMatchObject({ kind, id }); expect(preview.undo).toBeUndefined()
  expect(snapshot(store)).toEqual(before); expect(calls).toHaveLength(called)
  const result = await json(mcp, name, { id, preview: false })
  expect(result.preview).toEqual(preview.preview)
  expect(store.directory.canonical(kind, id)).toBeNull()
  expect(await call(mcp, name, { id, preview: false })).toMatchObject({ isError: true })
  await json(mcp, 'undo_directory_merge', { token: result.undo.token })
  expect(store.directory.canonical(kind, id)).toBe(id)
  expect(store.db.prepare('SELECT * FROM meetings ORDER BY id').all()).toEqual(meetings)
  expect(snapshot(store).map(table => table.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))))).toEqual(before.map(table => table.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))))
})

it('MCP never deletes self, for previews or writes', async () => {
  const { mcp, store, calls } = setup({ changes: true })
  store.createMeeting({ title: 'Self fixture', startedAt: 1, endedAt: 2, app: null, eventId: 'calendar', ownEmail: 'owner@cedar.example', state: 'done', attendees: [{ name: 'Owner', email: 'owner@cedar.example' }] })
  const me = store.directory.people().find(p => p.isMe)!, before = snapshot(store), called = calls.length
  for (const preview of [true, false]) expect(await call(mcp, 'delete_person', { id: me.id, preview })).toMatchObject({ isError: true, text: expect.stringContaining('cannot delete yourself') })
  expect(snapshot(store)).toEqual(before); expect(calls).toHaveLength(called)
})

it('previews setting and clearing a local company logo, never accepting a URL or changing the company on preview', async () => {
  const { mcp, store, calls } = setup({ changes: true })
  const id = person(store).companyId!
  const image = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
  const before = snapshot(store)
  for (const bad of ['https://cedar.example/', '!!', 'PHN2Zy8+', 'A'.repeat(350000)]) {
    expect(await call(mcp, 'set_company_logo', { id, image: bad, preview: false })).toMatchObject({ isError: true })
  }
  expect(await call(mcp, 'set_company_logo', { id, image })).toMatchObject({ isError: true })
  expect(await call(mcp, 'clear_company_logo', { id })).toMatchObject({ isError: true })
  expect(await json(mcp, 'set_company_logo', { id, image, preview: true })).toMatchObject({ preview: { id, had_logo: false, has_logo: true } })
  expect(snapshot(store)).toEqual(before)
  expect(calls.filter(c => c[0] === 'changed')).toHaveLength(0)
  await json(mcp, 'set_company_logo', { id, image, preview: false })
  expect(store.directory.company(id)?.picture).toBe('data:image/png;base64,' + image)
  expect(await json(mcp, 'clear_company_logo', { id, preview: true })).toMatchObject({ preview: { id, had_logo: true, has_logo: false } })
  expect(store.directory.company(id)?.picture).toBeTruthy()
  await json(mcp, 'clear_company_logo', { id, preview: false })
  expect(store.directory.company(id)?.picture).toBeNull()
  expect(calls.filter(c => c[0] === 'changed')).toHaveLength(2)
})

it('rechecks write access and never logs image bytes if permission changes during decoding', async () => {
  const image = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
  const { mcp, store, logs, allowChanges } = setup({ changes: true, app: {
    logoImage: async () => { allowChanges(false); return 'data:image/png;base64,' + image },
  } })
  const id = person(store).companyId!
  const before = snapshot(store)
  expect(await call(mcp, 'set_company_logo', { id, image, preview: false })).toMatchObject({ isError: true })
  expect(snapshot(store)).toEqual(before)
  expect(logs.join(' ')).not.toContain(image)
})
