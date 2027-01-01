import { beforeEach, describe, expect, it, vi } from 'vitest'
import { openStore, type Store } from '../src/main/store'
import { initMeetings, onMeetingStart, onMeetingStopSaved, createFolderNote, renameMeeting, resumeMeeting, startMeeting, startPreparedMeeting, stopMeeting, type StopBy } from '../src/main/meeting'
import { createEmptyStarts, emptyStart, EMPTY_START_MS, type EmptyStartFacts } from '../src/main/emptyStart'

const blank: EmptyStartFacts = {
  meeting: { state: 'stopped', startedAt: 1000, endedAt: 9000, eventId: null, titleSource: 'generic', attendees: [] },
  notes: { mine: '', enhanced: null, edited: false }, segments: 0, chats: 0, inUse: false, folders: [],
}
const withMeeting = (patch: Partial<EmptyStartFacts['meeting']>): EmptyStartFacts => ({ ...blank, meeting: { ...blank.meeting, ...patch } })

describe('emptyStart', () => {
  it('is a short stopped recording with nothing in it and no calendar event', () => {
    expect(emptyStart(blank)).toBe(true)
    expect(emptyStart(withMeeting({ endedAt: 1000 + EMPTY_START_MS }))).toBe(true)
  })
  it('keeps anything longer, linked, named, written in, heard, asked about or in use', () => {
    expect(emptyStart(withMeeting({ endedAt: 1000 + EMPTY_START_MS + 1 }))).toBe(false)
    expect(emptyStart(withMeeting({ eventId: 'e1' }))).toBe(false)
    expect(emptyStart(withMeeting({ titleSource: 'user' }))).toBe(false)
    expect(emptyStart(withMeeting({ titleSource: 'auto' }))).toBe(false)
    expect(emptyStart(withMeeting({ attendees: [{ name: 'Ann', email: null }] }))).toBe(false)
    expect(emptyStart(withMeeting({ summaryTemplate: 'general' as EmptyStartFacts['meeting']['summaryTemplate'] }))).toBe(false)
    expect(emptyStart(withMeeting({ keepAttendees: true }))).toBe(false)
    expect(emptyStart(withMeeting({ state: 'recording' }))).toBe(false)
    expect(emptyStart(withMeeting({ trashedAt: 5 }))).toBe(false)
    expect(emptyStart({ ...blank, notes: { mine: 'hello', enhanced: null, edited: false } })).toBe(false)
    expect(emptyStart({ ...blank, notes: { mine: '', enhanced: '# Summary', edited: false } })).toBe(false)
    expect(emptyStart({ ...blank, segments: 1 })).toBe(false)
    expect(emptyStart({ ...blank, chats: 1 })).toBe(false)
    expect(emptyStart({ ...blank, inUse: true })).toBe(false)
  })
  it('keeps a recording whose words are only read from its audio later', () => {
    expect(emptyStart(withMeeting({ transcriptionDeferred: true }))).toBe(false)
    expect(emptyStart(withMeeting({ transcriptionPending: true }))).toBe(false)
  })
})

describe('empty starts', () => {
  let store: Store
  let removed: string[]
  let settled: Array<() => void>
  let done: Promise<boolean>[]
  let now: ReturnType<typeof vi.spyOn>
  let live: boolean
  beforeEach(() => {
    store = openStore(':memory:'); initMeetings(store)
    removed = []; settled = []; done = []; live = true
    now = vi.spyOn(Date, 'now').mockReturnValue(1000)
    const starts = createEmptyStarts({
      settle: () => new Promise<void>((resolve) => { settled.push(resolve) }),
      facts: (id) => { const meeting = store.meeting(id); return meeting && { meeting, notes: store.notes(id), segments: store.segments(id, { hidden: true }).length, chats: store.chatTurns(id).length, inUse: false, folders: store.foldersOf(id).map(f => f.id) } },
      remove: async (id) => { removed.push(id); store.deleteMeeting(id); return 'deleted' },
      live: () => live, folders: (id) => store.foldersOf(id).map(f => f.id),
    })
    const offStart = onMeetingStart(starts.started), offStop = onMeetingStopSaved((m) => { done.push(starts.stopped(m)) })
    return () => { offStart(); offStop(); now.mockRestore() }
  })
  const stopAfter = (id: string, ms: number, by: StopBy = 'note') => { now.mockReturnValue(1000 + ms); stopMeeting(id, by) }
  const finish = async () => { settled.splice(0).forEach((resolve) => resolve()); return Promise.all(done) }

  it('leaves nothing of a new recording stopped right away with nothing heard', async () => {
    const m = startMeeting({ title: '', event: null, app: null })
    stopAfter(m.id, 8000)
    // not before every word heard is written down
    await Promise.resolve()
    expect(removed).toEqual([])
    expect(await finish()).toEqual([true])
    expect(removed).toEqual([m.id])
    expect(store.meeting(m.id)).toBeUndefined()
  })
  it('keeps it when words arrive after Stop', async () => {
    const m = startMeeting({ title: '', event: null, app: null })
    stopAfter(m.id, 8000)
    store.addSegments([{ meetingId: m.id, track: 'me', startMs: 0, endMs: 900, text: 'One thing before I forget', speaker: null }])
    expect(await finish()).toEqual([false])
    expect(store.meeting(m.id)).toBeDefined()
  })
  it('keeps one with notes typed or a title given', async () => {
    const a = startMeeting({ title: '', event: null, app: null })
    store.setNotes(a.id, { mine: 'Ask about pricing' })
    stopAfter(a.id, 5000)
    const b = startMeeting({ title: '', event: null, app: null })
    renameMeeting(b.id, 'Pricing call')
    stopAfter(b.id, 5000)
    expect(await finish()).toEqual([false, false])
    expect(removed).toEqual([])
  })
  it('keeps one whose live transcript never ran', async () => {
    live = false
    const m = startMeeting({ title: '', event: null, app: null })
    stopAfter(m.id, 3000)
    expect(await finish()).toEqual([false])
    expect(settled).toEqual([])
    expect(removed).toEqual([])
  })
  it('lets one started in a folder go, and keeps one put in a folder after', async () => {
    const folder = store.createFolder('Clients')
    const a = startMeeting({ title: '', event: null, app: null, folderId: folder.id })
    stopAfter(a.id, 3000)
    now.mockReturnValue(1000)
    const b = startMeeting({ title: '', event: null, app: null })
    store.addToFolder(folder.id, b.id)
    stopAfter(b.id, 3000)
    expect(await finish()).toEqual([true, false])
    expect(removed).toEqual([a.id])
  })
  it('keeps one past twenty seconds, and one on a calendar event', async () => {
    const long = startMeeting({ title: '', event: null, app: null })
    stopAfter(long.id, EMPTY_START_MS + 1)
    now.mockReturnValue(1000)
    const onEvent = startMeeting({ title: 'Design review', event: { id: 'e1', title: 'Design review', start: 1000, end: 2000, attendees: [], url: null }, app: null })
    stopAfter(onEvent.id, 3000)
    expect(await finish()).toEqual([false, false])
    expect(settled).toEqual([])
    expect(removed).toEqual([])
  })
  it('keeps a note that was there before the recording, and a resumed meeting', async () => {
    const note = createFolderNote()
    const recording = startPreparedMeeting(note.id)!
    stopAfter(recording.id, 3000)
    expect(await finish()).toEqual([false])
    const m = startMeeting({ title: '', event: null, app: null })
    stopAfter(m.id, 60_000)
    await finish()
    now.mockReturnValue(100_000)
    resumeMeeting(m.id, { part: 1, startMs: 60_000 })
    stopAfter(m.id, 100_000)
    await finish()
    expect(removed).toEqual([])
  })
  it('keeps one the person did not stop themselves', async () => {
    for (const by of ['recorder', 'quit', 'call-ended', 'ai-app'] as const) {
      const m = startMeeting({ title: '', event: null, app: null })
      stopAfter(m.id, 3000, by)
      now.mockReturnValue(1000)
    }
    expect(await finish()).toEqual([false, false, false, false])
    expect(removed).toEqual([])
  })
})
