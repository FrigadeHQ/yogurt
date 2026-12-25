import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { openStore, type Store } from '../src/main/store'
import { hookNotes } from '../src/main/notes'
import { FakeEngine } from '../src/main/notes/fake'
import { createNotesModel } from '../src/main/notes/model'
import { chineseGistPrompt, cleanGist, createMeetingGists, GIST_CATCH_UP_LIMIT, gistPrompt } from '../src/main/notes/gist'
import { createQueue, type JobKind } from '../src/main/notes/queue'

const stores: Store[] = [], dirs: string[] = [], stops: Array<() => Promise<void>> = []
beforeEach(() => vi.stubEnv('YOGURT_FAKE_LLM_MS', '0'))
afterEach(async () => {
  await Promise.all(stops.splice(0).map(stop => stop()))
  stores.splice(0).forEach(store => store.close())
  dirs.splice(0).forEach(dir => rmSync(dir, { recursive: true, force: true }))
  vi.restoreAllMocks(); vi.unstubAllEnvs()
})
function setup(o: { recording?: () => boolean; smallMac?: boolean; ready?: () => boolean } = {}) {
  const store = openStore(':memory:'); stores.push(store)
  const engine = new FakeEngine(), chat = vi.spyOn(engine, 'chat')
  const model = createNotesModel({ engine, modelPath: () => 'fake-notes-model' })
  const queue = createQueue({ recording: o.recording ?? (() => false), smallMac: o.smallMac ?? false, modelReady: o.ready })
  const changed = vi.fn(), gists = createMeetingGists({ store, queue, model, changed, resuming: () => false })
  stops.push(gists.stop)
  const meeting = (at = 1, enhanced: string | null = 'The site launches Tuesday; the draft is due Friday.') => {
    const m = store.createMeeting({ title: 'Release planning', startedAt: at, endedAt: at + 1, state: 'done', attendees: [], eventId: null, app: null })
    store.setNotes(m.id, { enhanced })
    return m
  }
  const prompts = () => chat.mock.calls.map(([req]) => req.messages.at(-1)!.content).filter(p => p.startsWith(gistPrompt) || p.startsWith(chineseGistPrompt))
  const settled = () => vi.waitFor(() => expect(queue.busy()).toBe(false))
  const notes = () => {
    const n = hookNotes({ store, model, queue, changed, onStop: () => {}, transcribed: async () => {}, language: () => null, send: () => {} })
    stops.push(n.stopGists)
    return n
  }
  return { store, engine, chat, model, queue, changed, gists, meeting, prompts, settled, notes }
}
const line = 'Tuesday launch agreed, release notes draft due Friday'
const chineseLine = '提高青瓷杯抽检至36箱并暂停发货直至验收合格'

describe('short line cleaner', () => {
  it.each([
    ['  **“Tuesday launch agreed, release notes draft due Friday.”**  ', line],
    ['# Summary: Tuesday launch agreed, release notes draft due Friday.', line],
    ['- __Tuesday launch agreed, release notes draft due Friday__', line],
    ['```text\nTuesday launch agreed, release notes draft due Friday\n```', line],
    ['[Tuesday launch](https://example.com) agreed, release notes draft due Friday', line],
    ['«Lancement mardi et brouillon attendu vendredi.»', 'Lancement mardi et brouillon attendu vendredi'],
    ['「火曜日に公開、金曜日までに原稿を準備。」', '火曜日に公開、金曜日までに原稿を準備'],
    [chineseLine, chineseLine],
    ['青禾与山茶店试点预算定为2400元并安排验收', '青禾与山茶店试点预算定为2400元并安排验收'],
    ['**一句话摘要：**“青瓷杯抽检增至36箱，确认无破损后恢复发货。”', '青瓷杯抽检增至36箱，确认无破损后恢复发货'],
    ['會議摘要：「團隊決定先在兩間門市試行，預算上限為2,400元。」', '團隊決定先在兩間門市試行，預算上限為2,400元'],
    ['AI 试点预算改为 128,500.50 元，验收后再推广', 'AI 试点预算改为 128,500.50 元，验收后再推广'],
    ['抽检数量调整为36箱\n验收合格后恢复发货', ''],
    ['抽检数量调整为36箱\r验收合格后恢复发货', ''],
    ['中 ' + Array(15).fill('a').join(' '), ''],
    ['甲'.repeat(39) + '𠮷', '甲'.repeat(39) + '𠮷'],
    ['甲'.repeat(41), ''],
    ['', ''], ['**...**', ''], ['NONE', ''],
    ['This meeting covered the release plan', ''], ['The team discussed the release plan', ''],
    ['One short answer\nAnother competing answer', ''],
    ['<b>Launch plan agreed for next week</b>', ''],
    [Array(15).fill('word').join(' '), ''],
    [Array(14).fill('word').join(' '), Array(14).fill('word').join(' ')],
  ])('cleans or rejects %j', (raw, expected) => expect(cleanGist(raw)).toBe(expected))
})

it.each(['A date for the 上海 pilot is still missing.', '新商品の発売日を金曜日に決めました。', '서울 본사에서 신규 계약을 검토합니다.'])('keeps the original prompt for %s', async input => {
  const s = setup(), m = s.meeting(1, input)
  await s.gists.schedule(m.id)
  expect(s.prompts()).toEqual([`${gistPrompt}\n\nNotes:\n${input}`])
})

it('reports rejected lengths without logging meeting text or saving a clipped sentence', async () => {
  const s = setup(), m = s.meeting(1, '会议内部资料')
  const info = vi.spyOn(console, 'info').mockImplementation(() => {})
  s.chat.mockResolvedValue('特殊项目'.repeat(11))
  await s.gists.schedule(m.id)
  expect(s.store.gist(m.id)).toBeNull()
  expect(s.chat).toHaveBeenCalledTimes(1)
  const log = JSON.stringify(info.mock.calls)
  expect(log).toContain('44 characters')
  expect(log).not.toMatch(/会议内部资料|特殊项目/)
})

it('fills a missing Chinese short line once and preserves the edited notes, transcript and existing lines', async () => {
  const s = setup(), m = s.meeting(1, null), existing = s.meeting(2)
  const source = '## 抽检要求\n- 提高青瓷杯抽检数量，验收合格后恢复发货。'
  s.store.setNotes(m.id, { enhanced: source, edited: true, mine: 'Personal notes stay private' })
  s.store.addSegments([{ meetingId: m.id, track: 'me', startMs: 0, endMs: 1000, text: '提高到36箱', speaker: null }])
  s.store.setGist(existing.id, '原来的一句话摘要')
  const before = s.store.notes(m.id), transcript = s.store.segments(m.id)
  s.chat.mockResolvedValue(chineseLine)
  await s.gists.catchUp()
  expect(s.prompts()).toEqual([`${chineseGistPrompt}\n\n会议纪要\n${source}`])
  expect(s.store.meetingCards({ limit: 2, ids: [m.id] })[0].gist).toBe(chineseLine)
  expect(s.store.meetingRail().find(r => r.id === m.id)?.summary).toBe(chineseLine)
  expect(s.store.notes(m.id)).toEqual(before)
  expect(s.store.segments(m.id)).toEqual(transcript)
  expect(s.store.gist(existing.id)).toBe('原来的一句话摘要')
  expect(s.store.meetingsWithoutGist(20)).toEqual([])
  expect(s.changed.mock.calls).toEqual([[m.id]])
})

it('writes a line after the saved summary and title, refreshes it on rewrite, and leaves user edits alone', async () => {
  const s = setup(), m = s.meeting(1, null), notes = s.notes()
  s.store.updateMeeting(m.id, { titleSource: 'generic' })
  s.store.setNotes(m.id, { mine: 'Ship on Tuesday and prepare the release notes by Friday.' })
  const answer = FakeEngine.prototype.chat.bind(s.engine)
  s.chat.mockRestore()
  const calls: string[] = []
  vi.spyOn(s.engine, 'chat').mockImplementation(async (req, token, signal) => {
    const prompt = req.messages.at(-1)!.content
    calls.push(prompt)
    if (prompt.startsWith(gistPrompt)) expect(s.store.notes(m.id).enhanced).toContain('## Launch plan')
    return answer(req, token, signal)
  })
  await notes.writeAgain(m.id); await s.settled()
  expect(s.store.gist(m.id)).toBe(line)
  expect(calls.at(-1)).toBe(`${gistPrompt}\n\nNotes:\n${s.store.notes(m.id).enhanced}`)
  expect(calls.findIndex(p => p.startsWith('Now give this meeting a title'))).toBeLessThan(calls.findIndex(p => p.startsWith(gistPrompt)))
  expect(s.changed).toHaveBeenLastCalledWith(m.id)
  notes.setEnhanced(m.id, 'An edit kept by the person taking notes', 1)
  notes.setMine(m.id, 'A new personal note', 1)
  expect(s.queue.busy()).toBe(false)
  expect(calls.filter(p => p.startsWith(gistPrompt))).toHaveLength(1)
  expect(s.store.gist(m.id)).toBe(line)
  await notes.writeAgain(m.id); await s.settled()
  expect(calls.filter(p => p.startsWith(gistPrompt))).toHaveLength(2)
  expect(s.store.gist(m.id)).toBe(line)
})

it('catches up once, newest first, at most 20 eligible meetings, skipping existing lines', async () => {
  const s = setup(), meetings = Array.from({ length: 25 }, (_, i) => s.meeting(i))
  const existing = s.meeting(30); s.store.setGist(existing.id, 'A line already saved for this meeting')
  const trash = s.meeting(31); s.store.trashMeeting(trash.id)
  const recording = s.meeting(32); s.store.updateMeeting(recording.id, { state: 'recording' })
  s.meeting(33, ' \n\t ')
  await s.gists.catchUp(); await s.gists.catchUp()
  expect(GIST_CATCH_UP_LIMIT).toBe(20)
  expect(s.changed.mock.calls.map(([id]) => id)).toEqual(meetings.slice(-20).reverse().map(m => m.id))
  expect(s.prompts()).toHaveLength(20)
  expect(meetings.slice(0, 5).map(m => s.store.gist(m.id))).toEqual(Array(5).fill(null))
  expect(s.store.gist(existing.id)).toBe('A line already saved for this meeting')
  expect(s.store.gist(trash.id)).toBeNull()
  expect(s.store.gist(recording.id)).toBeNull()
})

it('waits for the notes model and uses the summary, or personal notes, capped at 6000 characters', async () => {
  let ready = false
  const s = setup({ ready: () => ready }), m = s.meeting(1, 'Summary '.repeat(1000))
  s.store.setNotes(m.id, { mine: 'Do not use this when a summary exists' })
  const run = s.gists.catchUp()
  expect(s.chat).not.toHaveBeenCalled()
  ready = true; s.queue.modelArrived(); await run
  expect(s.prompts()[0]).toBe(`${gistPrompt}\n\nNotes:\n${'Summary '.repeat(1000).slice(0, 6000)}`)
  const own = s.meeting(2, ' \n '); s.store.setNotes(own.id, { mine: 'Personal notes '.repeat(1000) })
  await s.gists.schedule(own.id)
  expect(s.prompts()[1]).toBe(`${gistPrompt}\n\nNotes:\n${'Personal notes '.repeat(1000).slice(0, 6000)}`)
})

it.each([false, true])('runs no short-line inference while recording (small computer: %s)', async smallMac => {
  let recording = true
  const s = setup({ recording: () => recording, smallMac }), m = s.meeting()
  const run = s.gists.catchUp()
  expect(s.chat).not.toHaveBeenCalled()
  expect(s.store.gist(m.id)).toBeNull()
  recording = false; s.queue.recordingChanged(); await run
  expect(s.store.gist(m.id)).toBe(line)
})

it.each([false, true])('discards a partial line when recording starts and retries after it ends (small computer: %s)', async smallMac => {
  let recording = false, interrupted = false
  const s = setup({ recording: () => recording, smallMac }), m = s.meeting()
  const answer = FakeEngine.prototype.chat.bind(s.engine)
  let started!: () => void
  const heard = new Promise<void>(resolve => { started = resolve })
  s.chat.mockImplementation((req, token, signal) => answer(req, text => {
    token(text)
    if (!interrupted) { interrupted = true; recording = true; s.queue.recordingChanged(); started() }
  }, signal))
  const run = s.gists.catchUp()
  await heard
  expect(s.store.gist(m.id)).toBeNull()
  expect(s.chat).toHaveBeenCalledTimes(1)
  recording = false; s.queue.recordingChanged(); await run
  expect(s.store.gist(m.id)).toBe(line)
  expect(s.chat).toHaveBeenCalledTimes(2)
})

it.each<JobKind>(['enhance', 'chat', 'names', 'voices', 'readahead', 'index', 'folder'])('yields active catch-up to %s and retries it afterward', async kind => {
  const s = setup(), m = s.meeting(), answer = FakeEngine.prototype.chat.bind(s.engine)
  let entered!: () => void, first = true
  const started = new Promise<void>(resolve => { entered = resolve })
  s.chat.mockImplementation(async (req, token, signal) => {
    if (first) {
      first = false; entered()
      await new Promise<void>(resolve => signal!.addEventListener('abort', () => resolve(), { once: true }))
      return 'A partial line that must never be saved'
    }
    return answer(req, token, signal)
  })
  const run = s.gists.catchUp(); await started
  await s.queue.enqueue(async () => { expect(s.store.gist(m.id)).toBeNull() }, kind)
  await run
  expect(s.store.gist(m.id)).toBe(line)
  expect(s.chat).toHaveBeenCalledTimes(2)
})

it('keeps catch-up behind all queued work, including a summary added later', async () => {
  let ready = false
  const s = setup({ ready: () => ready }), m = s.meeting(), order: string[] = []
  const run = s.gists.catchUp()
  const work = (['readahead', 'index', 'folder', 'enhance', 'names', 'voices', 'chat'] as JobKind[]).map(kind => s.queue.enqueue(async () => { order.push(kind); expect(s.store.gist(m.id)).toBeNull() }, kind))
  ready = true; s.queue.modelArrived()
  await Promise.all([...work, run])
  expect(order).toHaveLength(7)
  expect(s.store.gist(m.id)).toBe(line)
})

it.each(['edit', 'trash', 'delete', 'resume', 'quit'] as const)('does not save an obsolete answer after %s', async action => {
  const s = setup(), m = s.meeting()
  s.chat.mockImplementation(async () => {
    if (action === 'edit') s.store.setNotes(m.id, { enhanced: 'Changed while inference was running' })
    if (action === 'trash') s.store.trashMeeting(m.id)
    if (action === 'delete') { s.queue.cancel(m.id); s.store.deleteMeeting(m.id) }
    if (action === 'resume') { void s.queue.cancelAnalysis(m.id); s.store.updateMeeting(m.id, { state: 'recording' }) }
    if (action === 'quit') void s.gists.stop()
    return line
  })
  await s.gists.catchUp()
  expect(s.store.gist(m.id)).toBeNull()
  expect(s.changed).not.toHaveBeenCalled()
})

it('quit aborts the active job, drops the rest of catch-up and prevents new work', async () => {
  const s = setup(); s.meeting(1); s.meeting(2)
  let entered!: () => void
  const started = new Promise<void>(resolve => { entered = resolve })
  s.chat.mockImplementation(async (_req, _token, signal) => {
    entered()
    await new Promise<void>(resolve => signal!.addEventListener('abort', () => resolve(), { once: true }))
    return line
  })
  const run = s.gists.catchUp(); await started
  await s.gists.stop(); await run; await s.gists.catchUp()
  expect(s.chat).toHaveBeenCalledTimes(1)
  expect(s.queue.busy()).toBe(false)
  expect(s.changed).not.toHaveBeenCalled()
})

it.each(['', Array(15).fill('word').join(' ')])('keeps the fallback when the model returns an unusable answer', async reply => {
  const s = setup(), m = s.meeting()
  s.chat.mockResolvedValue(reply)
  s.store.setGist(m.id, line)
  await s.gists.schedule(m.id, true)
  expect(s.store.gist(m.id)).toBeNull()
  expect(s.store.meetingCards({ limit: 1 })[0].preview).toContain('The site launches Tuesday')
})

it('exposes short lines only on list cards, preserving notes, search and the fallback preview', async () => {
  const s = setup(), m = s.meeting()
  const before = s.store.notes(m.id), search = s.store.search('draft', 10), preview = s.store.preview(m.id)
  await s.gists.schedule(m.id)
  expect(s.store.meetingCards({ limit: 1 })[0]).toMatchObject({ gist: line, preview })
  expect(s.store.notes(m.id)).toEqual(before)
  expect(s.store.meeting(m.id)).not.toHaveProperty('gist')
  expect(s.store.search('draft', 10)).toEqual(search)
  expect(s.store.preview(m.id)).toBe(preview)
})

it.each(['**Landing page and sharing**', '__Landing page and sharing__', '  **Landing page and sharing**  '])('omits a bold-only heading from the fallback: %s', heading => {
  const s = setup(), m = s.meeting(1, `${heading}\nThe project detail page is ready.`)
  expect(s.store.preview(m.id)).toBe('The project detail page is ready.')
  s.store.setNotes(m.id, { enhanced: null, mine: `${heading}\nPersonal notes stay off the row.` })
  expect(s.store.meetingCards({ limit: 1 })[0].preview).toBe('')
  s.store.setNotes(m.id, { enhanced: '**Keep** the **important details**' })
  expect(s.store.preview(m.id)).toBe('Keep the important details')
  s.store.setNotes(m.id, { enhanced: heading })
  expect(s.store.preview(m.id)).toBe('Landing page and sharing')
})

it('adds a nullable column to an old database, preserves it on reopen, and accepts legacy reads and writes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'yogurt-gist-')); dirs.push(dir)
  const file = join(dir, 'test.db'), old = new DatabaseSync(file)
  old.exec(`CREATE TABLE meetings (id TEXT PRIMARY KEY, title TEXT NOT NULL, started_at INTEGER NOT NULL, ended_at INTEGER, event_id TEXT, app TEXT, attendees TEXT NOT NULL DEFAULT '[]', state TEXT NOT NULL, language TEXT);
    INSERT INTO meetings (id, title, started_at, state) VALUES ('old', 'Existing meeting', 1, 'done');
    CREATE TABLE notes (id INTEGER PRIMARY KEY AUTOINCREMENT, meeting_id TEXT NOT NULL UNIQUE, mine TEXT NOT NULL DEFAULT '', enhanced TEXT);
    INSERT INTO notes (meeting_id, mine, enhanced) VALUES ('old', 'Personal notes', 'Existing summary');
    CREATE VIRTUAL TABLE notes_fts USING fts5(mine, enhanced, content='notes', content_rowid='id');
    INSERT INTO notes_fts(notes_fts) VALUES ('rebuild');`)
  old.close()
  const migrated = openStore(file)
  try {
    expect(migrated.db.prepare('PRAGMA table_info(meetings)').all().find(c => c.name === 'gist')).toMatchObject({ type: 'TEXT', notnull: 0, dflt_value: null })
    expect(migrated.gist('old')).toBeNull()
    expect(migrated.notes('old')).toMatchObject({ mine: 'Personal notes', enhanced: 'Existing summary' })
    migrated.setGist('old', line)
  } finally { migrated.close() }
  const legacy = new DatabaseSync(file)
  try {
    expect(legacy.prepare('SELECT title FROM meetings WHERE id = ?').get('old')?.title).toBe('Existing meeting')
    legacy.prepare('UPDATE notes SET mine = ? WHERE meeting_id = ?').run('Edited by an older build', 'old')
    legacy.prepare('INSERT INTO meetings (id, title, started_at, state) VALUES (?, ?, ?, ?)').run('legacy', 'Another meeting', 2, 'done')
  } finally { legacy.close() }
  const reopened = openStore(file); stores.push(reopened)
  expect(reopened.gist('old')).toBe(line)
  expect(reopened.gist('legacy')).toBeNull()
  expect(reopened.notes('old').mine).toBe('Edited by an older build')
})
