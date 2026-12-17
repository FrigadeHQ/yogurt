import { beforeEach, describe, expect, it, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openStore, type Store } from '../src/main/store'
import { initMeetings } from '../src/main/meeting'
import { AUDIO_SPEAKER } from '../src/shared/audioUpload'
import { applyOp, changesSince, FROM_IPHONE, notesHash, phoneFolderEditWins, type Change } from '../src/main/companion/records'

let store: Store
beforeEach(() => { store = openStore(':memory:'); initMeetings(store) })
const base = { endedAt: 2000, eventId: null, app: 'Zoom', attendees: [], state: 'done' as const }
const deps = () => ({ notesRewrite: (id: string, mine: string) => store.setNotes(id, { mine }), nowMs: () => 5000 })
const head = () => changesSince(store, 0, 10_000).cursor
const keys = (changes: Change[]) => changes.map((c) => `${c.entity}:${c.id}${c.deleted ? ':deleted' : ''}`)

describe('companion change log', () => {
  it('a new meeting, a notes edit, transcript lines and a folder change each appear once after the cursor', () => {
    const since = head()
    const m = store.createMeeting({ ...base, title: 'Banana sync', startedAt: 1000, attendees: [{ name: 'Ada Example', email: 'ada@example.com' }] })
    store.setNotes(m.id, { mine: 'first' })
    store.setNotes(m.id, { mine: 'second', enhanced: '## Summary' })
    store.addSegments([
      { meetingId: m.id, track: 'me', startMs: 0, endMs: 900, text: 'hello there', speaker: 'me' },
      { meetingId: m.id, track: 'them', startMs: 1000, endMs: 1900, text: 'hi back', speaker: null },
      { meetingId: m.id, track: 'me', startMs: 2000, endMs: 2500, text: 'an echo', speaker: 'me', hidden: true },
    ])
    const f = store.createFolder('Fruit')
    store.addToFolder(f.id, m.id)
    const { changes, cursor, more } = changesSince(store, since, 100)
    expect(more).toBe(false)
    expect(cursor).toBeGreaterThan(since)
    expect(keys(changes).sort()).toEqual([`folder:${f.id}`, `folderMembers:${f.id}`, `meeting:${m.id}`, `notes:${m.id}`, 'people:ada@example.com', `segments:${m.id}`].sort())
    const rec = (e: string) => changes.find((c) => c.entity === e)!.record
    expect(rec('meeting')).toEqual({ id: m.id, title: 'Banana sync', startedAt: 1000, endedAt: 2000, attendees: [{ name: 'Ada Example', email: 'ada@example.com' }], app: 'Zoom', trashedAt: null, language: null })
    expect(rec('notes')).toEqual({ meetingId: m.id, mine: 'second', summary: '## Summary', mineHash: notesHash('second') })
    expect(rec('segments')).toEqual({ meetingId: m.id, oneMic: false, segments: [{ startMs: 0, endMs: 900, speaker: 'me', text: 'hello there' }, { startMs: 1000, endMs: 1900, speaker: null, text: 'hi back' }] })
    expect(rec('folder')).toEqual({ id: f.id, name: 'Fruit', createdAt: f.createdAt, icon: 'folder', color: 'default', position: 0 })
    expect(rec('folderMembers')).toEqual({ folderId: f.id, meetingIds: [m.id] })
    expect(rec('people')).toEqual({ email: 'ada@example.com', displayName: null })
    // nothing new: nothing after the cursor
    expect(changesSince(store, cursor, 100)).toMatchObject({ changes: [], cursor, more: false })
    store.removeFromFolder(f.id, m.id)
    const after = changesSince(store, cursor, 100)
    expect(keys(after.changes)).toEqual([`folderMembers:${f.id}`])
    expect(after.changes[0].record).toEqual({ folderId: f.id, meetingIds: [] })
    expect(after.cursor).toBeGreaterThan(cursor)
  })

  it('pages with limit and more', () => {
    const since = head()
    for (const t of ['Apple', 'Pear', 'Plum']) store.createMeeting({ ...base, title: t, startedAt: 1000 })
    const one = changesSince(store, since, 2)
    expect(one.changes).toHaveLength(2)
    expect(one.more).toBe(true)
    const two = changesSince(store, one.cursor, 2)
    expect(two.changes).toHaveLength(1)
    expect(two.more).toBe(false)
    expect(two.changes.map((c) => (c.record as { title: string }).title)).toEqual(['Plum'])
  })

  it('clamps limit to 1..500 and stops a page early past about 1 MB, always with at least one change', () => {
    const since = head()
    const long = 'word '.repeat(60_000) // ~300 KB per transcript
    for (let i = 0; i < 5; i++) {
      const m = store.createMeeting({ ...base, title: `Long ${i}`, startedAt: 1000 + i })
      store.addSegments([{ meetingId: m.id, track: 'them', startMs: 0, endMs: 1, text: long, speaker: null }])
    }
    const all: Change[] = []
    let cursor = since, more = true, pages = 0
    while (more) {
      const page = changesSince(store, cursor, 500)
      expect(page.changes.length).toBeGreaterThan(0)
      expect(JSON.stringify(page.changes).length < 1_100_000 || page.changes.length === 1).toBe(true)
      all.push(...page.changes); cursor = page.cursor; more = page.more; pages++
    }
    expect(pages).toBeGreaterThan(1)
    expect(all.filter((c) => c.entity === 'segments')).toHaveLength(5)
    expect(changesSince(store, since, 0).changes).toHaveLength(1)
    expect(changesSince(store, since, Number.NaN).changes).toHaveLength(1)
    expect(changesSince(store, since, 10_000).changes.length).toBeLessThanOrEqual(500)
  })

  it('gives the log an epoch that stays the same across opens', () => {
    const dir = mkdtempSync(join(tmpdir(), 'yogurt-companion-'))
    try {
      const a = openStore(join(dir, 'yogurt.db'))
      const epoch = changesSince(a, 0, 10).epoch
      expect(epoch).toMatch(/^[0-9a-f-]{36}$/)
      a.close()
      const b = openStore(join(dir, 'yogurt.db'))
      expect(changesSince(b, 0, 10).epoch).toBe(epoch)
      b.close()
      expect(changesSince(store, 0, 10).epoch).not.toBe(epoch)
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })

  it('triggers are made again under a new version, so their columns can change', () => {
    const dir = mkdtempSync(join(tmpdir(), 'yogurt-companion-'))
    try {
      const a = openStore(join(dir, 'yogurt.db'))
      a.db.exec('DROP TRIGGER companion_meetings_au')
      a.db.prepare("UPDATE companion_meta SET value = '0' WHERE key = 'triggers'").run()
      a.close()
      const b = openStore(join(dir, 'yogurt.db'))
      const m = b.createMeeting({ ...base, title: 'Kiwi', startedAt: 1000 })
      const since = changesSince(b, 0, 500).cursor
      b.updateMeeting(m.id, { title: 'Kiwi two' })
      expect(keys(changesSince(b, since, 10).changes)).toEqual([`meeting:${m.id}`])
      b.close()
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })

  it('what was there before the log existed is sent from the start', () => {
    const dir = mkdtempSync(join(tmpdir(), 'yogurt-companion-'))
    try {
      const old = openStore(join(dir, 'yogurt.db'))
      const m = old.createMeeting({ ...base, title: 'Old one', startedAt: 1000 })
      // a database from before the companion: no log, no triggers
      for (const r of old.db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'companion_%'").all()) old.db.exec(`DROP TRIGGER ${String(r.name)}`)
      old.db.exec('DROP TABLE companion_changes')
      old.close()
      const reopened = openStore(join(dir, 'yogurt.db'))
      expect(keys(changesSince(reopened, 0, 100).changes)).toContain(`meeting:${m.id}`)
      reopened.close()
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })

  it('deleting a folder, and a meeting deleted for good, become tombstones; a trashed meeting is a record with trashedAt', () => {
    const m = store.createMeeting({ ...base, title: 'Cherry', startedAt: 1000 })
    const gone = store.createMeeting({ ...base, title: 'Lime', startedAt: 1000 })
    const f = store.createFolder('Stone fruit')
    store.addToFolder(f.id, m.id)
    const since = head()
    store.deleteFolder(f.id)
    store.trashMeeting(m.id, 4000)
    store.deleteMeeting(gone.id)
    const { changes } = changesSince(store, since, 100)
    expect(changes).toContainEqual({ entity: 'folder', id: f.id, deleted: true })
    expect(changes).toContainEqual({ entity: 'folderMembers', id: f.id, deleted: true })
    expect(changes).toContainEqual({ entity: 'meeting', id: gone.id, deleted: true })
    expect(changes.find((c) => c.entity === 'meeting' && c.id === m.id)?.record).toMatchObject({ trashedAt: 4000 })
    expect(new Set(keys(changes)).size).toBe(changes.length)
  })
})

describe('companion folder records', () => {
  const folders = (changes: Change[]) => changes.filter((c) => c.entity === 'folder').map((c) => c.deleted ? `${c.id}:deleted` : `${(c.record as { name: string }).name}:${(c.record as { position: number }).position}`).sort()

  it('a new icon and colour reach the phone, for that folder alone', () => {
    const a = store.createFolder('Apples'), b = store.createFolder('Berries', { icon: 'star', color: 'amber' })
    const since = head()
    store.setFolderAppearance(a.id, { icon: 'rocket', color: 'teal' })
    const { changes } = changesSince(store, since, 100)
    expect(keys(changes)).toEqual([`folder:${a.id}`])
    expect(changes[0].record).toEqual({ id: a.id, name: 'Apples', createdAt: a.createdAt, icon: 'rocket', color: 'teal', position: 0 })
    expect(changesSince(store, 0, 100).changes.find((c) => c.entity === 'folder' && c.id === b.id)?.record).toMatchObject({ icon: 'star', color: 'amber', position: 1 })
  })

  it('a new order reaches the phone as each folder\'s place in the list', () => {
    const a = store.createFolder('Apples'), b = store.createFolder('Berries'), c = store.createFolder('Cherries')
    const since = head()
    store.reorderFolders([c.id, a.id, b.id])
    expect(folders(changesSince(store, since, 100).changes)).toEqual(['Apples:1', 'Berries:2', 'Cherries:0'])
  })

  it('a folder made, renamed or deleted sends the others again with the places they moved to', () => {
    store.createFolder('Berries'); const c = store.createFolder('Cherries')
    let since = head()
    // by name until the first reorder: a new one can land in front
    const a = store.createFolder('Apples')
    expect(folders(changesSince(store, since, 100).changes)).toEqual(['Apples:0', 'Berries:1', 'Cherries:2'])
    since = head()
    store.renameFolder(a.id, 'Zucchini')
    expect(folders(changesSince(store, since, 100).changes)).toEqual(['Berries:0', 'Cherries:1', 'Zucchini:2'])
    since = head()
    store.deleteFolder(c.id)
    expect(folders(changesSince(store, since, 100).changes)).toEqual(['Berries:0', 'Zucchini:1', `${c.id}:deleted`].sort())
    // each still once in the log
    const all = keys(changesSince(store, 0, 100).changes)
    expect(new Set(all).size).toBe(all.length)
  })

  it('folders from before their look and place were logged are sent once more, and count as last changed when made', () => {
    const dir = mkdtempSync(join(tmpdir(), 'yogurt-companion-'))
    try {
      const a = openStore(join(dir, 'yogurt.db'))
      const f = a.createFolder('Fruit', { icon: 'flask', color: 'rose' })
      const gone = a.createFolder('Gone')
      a.deleteFolder(gone.id)
      const since = changesSince(a, 0, 100).cursor
      // as an earlier version left it: triggers for the name only, no edit times
      a.db.prepare("UPDATE companion_meta SET value = '1' WHERE key = 'triggers'").run()
      a.db.exec('ALTER TABLE folders DROP COLUMN name_changed_at; ALTER TABLE folders DROP COLUMN appearance_changed_at')
      a.close()
      const b = openStore(join(dir, 'yogurt.db'))
      const { changes } = changesSince(b, since, 100)
      expect(changes).toEqual([{ entity: 'folder', id: f.id, record: { id: f.id, name: 'Fruit', createdAt: f.createdAt, icon: 'flask', color: 'rose', position: 0 } }])
      expect(b.folderChangedAt(f.id)).toEqual({ name: f.createdAt, appearance: f.createdAt })
      // the deleted folder's row is still there for a phone that hasn't heard
      expect(changesSince(b, 0, 100).changes).toContainEqual({ entity: 'folder', id: gone.id, deleted: true })
      const top = changesSince(b, 0, 100).cursor
      b.close()
      // and only that once
      const c = openStore(join(dir, 'yogurt.db'))
      expect(changesSince(c, top, 100).changes).toEqual([])
      c.close()
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
})

describe('companion one-mic meetings', () => {
  it('an uploaded or phone recording says oneMic and names nobody, never the reserved audio speaker', () => {
    const m = store.createMeeting({ ...base, title: 'Room chat', startedAt: 1000, source: 'audio-file' })
    store.addSegments([{ meetingId: m.id, track: 'them', startMs: 0, endMs: 900, text: 'made-up line', speaker: AUDIO_SPEAKER }])
    const seg = changesSince(store, 0, 100).changes.find((c) => c.entity === 'segments' && c.id === m.id)!.record
    expect(seg).toEqual({ meetingId: m.id, oneMic: true, segments: [{ startMs: 0, endMs: 900, speaker: null, text: 'made-up line' }] })
  })
})

describe('companion ops', () => {
  it('setMine with the matching base replaces My notes', () => {
    const m = store.createMeeting({ ...base, title: 'Grape', startedAt: 1000 })
    store.setNotes(m.id, { mine: 'desk' })
    expect(applyOp(store, { kind: 'setMine', meetingId: m.id, text: 'phone', baseHash: notesHash('desk') }, deps())).toEqual({ applied: true })
    expect(store.notes(m.id).mine).toBe('phone')
  })

  it('setMine with a stale base keeps the desktop text and adds the phone text under a heading', () => {
    const m = store.createMeeting({ ...base, title: 'Grape', startedAt: 1000 })
    store.setNotes(m.id, { mine: 'desk edit' })
    const op = { kind: 'setMine' as const, meetingId: m.id, text: 'phone edit', baseHash: notesHash('older') }
    expect(applyOp(store, op, deps())).toEqual({ applied: true, merged: true })
    expect(FROM_IPHONE).toBe('\n\n## From your iPhone\n\n')
    expect(store.notes(m.id).mine).toBe('desk edit\n\n## From your iPhone\n\nphone edit')
    // sent again (a retry): not added twice
    expect(applyOp(store, op, deps())).toEqual({ applied: true, merged: true })
    expect(store.notes(m.id).mine).toBe('desk edit\n\n## From your iPhone\n\nphone edit')
  })

  it('a short phone text found inside the desktop notes is still added', () => {
    const m = store.createMeeting({ ...base, title: 'Grape', startedAt: 1000 })
    store.setNotes(m.id, { mine: 'book' })
    expect(applyOp(store, { kind: 'setMine', meetingId: m.id, text: 'ok', baseHash: notesHash('older') }, deps())).toEqual({ applied: true, merged: true })
    expect(store.notes(m.id).mine).toBe('book' + FROM_IPHONE + 'ok')
  })

  it('a phone text that only starts an earlier phone block is still added; a block in the middle counts as there', () => {
    const m = store.createMeeting({ ...base, title: 'Grape', startedAt: 1000 })
    store.setNotes(m.id, { mine: 'desk' + FROM_IPHONE + 'phone edit' })
    applyOp(store, { kind: 'setMine', meetingId: m.id, text: 'phone', baseHash: notesHash('older') }, deps())
    expect(store.notes(m.id).mine).toBe('desk' + FROM_IPHONE + 'phone edit' + FROM_IPHONE + 'phone')
    // 'phone edit' is a whole block followed by another one: a retry, not added again
    applyOp(store, { kind: 'setMine', meetingId: m.id, text: 'phone edit', baseHash: notesHash('older') }, deps())
    expect(store.notes(m.id).mine).toBe('desk' + FROM_IPHONE + 'phone edit' + FROM_IPHONE + 'phone')
  })

  it('setMine with the text the desktop already has writes nothing', () => {
    const m = store.createMeeting({ ...base, title: 'Grape', startedAt: 1000 })
    store.setNotes(m.id, { mine: 'same' })
    const since = head()
    let writes = 0
    expect(applyOp(store, { kind: 'setMine', meetingId: m.id, text: 'same', baseHash: notesHash('older') }, { ...deps(), notesRewrite: () => { writes++ } })).toEqual({ applied: true })
    expect(writes).toBe(0)
    expect(changesSince(store, since, 10).changes).toEqual([])
  })

  it('notesHash is sha256 of the NFC text', () => {
    expect(notesHash('café')).toBe(notesHash('café'))
    expect(notesHash('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
  })

  it('rename, folders, trash and restore go through the desktop rules', () => {
    const m = store.createMeeting({ ...base, title: 'Melon', startedAt: 1000 })
    const f = store.createFolder('Fruit')
    expect(applyOp(store, { kind: 'rename', meetingId: m.id, title: '  Melon   review ' }, deps())).toEqual({ applied: true })
    expect(store.meeting(m.id)).toMatchObject({ title: 'Melon review', titleSource: 'user' })
    applyOp(store, { kind: 'addToFolder', meetingId: m.id, folderId: f.id }, deps())
    expect(store.folderMeetingIds(f.id)).toEqual([m.id])
    applyOp(store, { kind: 'removeFromFolder', meetingId: m.id, folderId: f.id }, deps())
    expect(store.folderMeetingIds(f.id)).toEqual([])
    applyOp(store, { kind: 'trash', meetingId: m.id }, deps())
    expect(store.meeting(m.id)?.trashedAt).toBe(5000)
    expect(store.trashed().map((t) => t.id)).toEqual([m.id])
    applyOp(store, { kind: 'restore', meetingId: m.id }, deps())
    expect(store.meeting(m.id)?.trashedAt).toBeUndefined()
  })

  it('refuses an op for a meeting or folder that is not there, and never trashes a recording', () => {
    const rec = store.createMeeting({ ...base, title: 'Live', startedAt: 1000, state: 'recording' })
    expect(() => applyOp(store, { kind: 'rename', meetingId: 'nope', title: 'x' }, deps())).toThrow('gone')
    expect(() => applyOp(store, { kind: 'addToFolder', meetingId: rec.id, folderId: 'nope' }, deps())).toThrow('gone')
    expect(() => applyOp(store, { kind: 'trash', meetingId: rec.id }, deps())).toThrow('recording')
    expect(store.meeting(rec.id)?.trashedAt).toBeUndefined()
  })
})

describe('companion folder ops', () => {
  const ID = '0b6e2f0a-5c1d-4e8b-9a3f-7d2c4e6f8a10'
  /** the computer's clock for these ops */
  const at = (now: number, changed?: () => void) => ({ ...deps(), nowMs: () => now, foldersChanged: changed })
  /** a folder here whose name and look were last changed at `when` */
  const folder = (when: number, name = 'Fruit') => store.createFolder(name, { icon: 'folder', color: 'default' }, { id: randomUUID(), at: when })

  it('createFolder makes the phone\'s folder with its id, name and look, last in a chosen order, and tells the windows', () => {
    const a = store.createFolder('Apples'), b = store.createFolder('Berries')
    store.reorderFolders([b.id, a.id])
    const since = head()
    let told = 0
    expect(applyOp(store, { kind: 'createFolder', folderId: ID, name: '  Phone   folder ', icon: 'rocket', color: 'teal', at: 3000 }, at(5000, () => { told++ }))).toEqual({ applied: true })
    expect(told).toBe(1)
    expect(store.folders().map((f) => f.id)).toEqual([b.id, a.id, ID])
    expect(store.folder(ID)).toMatchObject({ id: ID, name: 'Phone folder', icon: 'rocket', color: 'teal', createdAt: 3000 })
    expect(store.folderChangedAt(ID)).toEqual({ name: 3000, appearance: 3000 })
    expect(changesSince(store, since, 100).changes.find((c) => c.id === ID)?.record).toEqual({ id: ID, name: 'Phone folder', createdAt: 3000, icon: 'rocket', color: 'teal', position: 2 })
    // a meeting goes into it like any other folder
    const m = store.createMeeting({ ...base, title: 'Melon', startedAt: 1000 })
    applyOp(store, { kind: 'addToFolder', meetingId: m.id, folderId: ID }, deps())
    expect(store.folderMeetingIds(ID)).toEqual([m.id])
  })

  it('createFolder sent again changes nothing', () => {
    applyOp(store, { kind: 'createFolder', folderId: ID, name: 'Phone folder', icon: 'rocket', color: 'teal', at: 3000 }, at(5000))
    store.renameFolder(ID, 'Renamed here', 4000)
    const since = head()
    let told = 0
    expect(applyOp(store, { kind: 'createFolder', folderId: ID, name: 'Phone folder', icon: 'rocket', color: 'teal', at: 3000 }, at(5000, () => { told++ }))).toEqual({ applied: true })
    expect(store.folder(ID)).toMatchObject({ name: 'Renamed here' })
    expect(store.folders()).toHaveLength(1)
    expect(told).toBe(0)
    expect(changesSince(store, since, 100).changes).toEqual([])
  })

  it('createFolder for a folder that was deleted here does not bring it back', () => {
    applyOp(store, { kind: 'createFolder', folderId: ID, name: 'Phone folder', icon: 'rocket', color: 'teal', at: 3000 }, at(5000))
    store.deleteFolder(ID)
    expect(() => applyOp(store, { kind: 'createFolder', folderId: ID, name: 'Phone folder', icon: 'rocket', color: 'teal', at: 3000 }, at(5000))).toThrow('gone')
    expect(store.folder(ID)).toBeUndefined()
  })

  it('the later change wins, for the name and for the look apart; the same moment goes to the phone', () => {
    const f = folder(1000)
    // a later rename on the phone
    expect(applyOp(store, { kind: 'renameFolder', folderId: f.id, name: ' Phone  name ', at: 2000 }, at(9000))).toEqual({ applied: true })
    expect(store.folder(f.id)?.name).toBe('Phone name')
    expect(store.folderChangedAt(f.id)).toEqual({ name: 2000, appearance: 1000 })
    // renamed here after the phone's next rename was made: this computer keeps its own
    store.renameFolder(f.id, 'Desk name', 4000)
    const since = head()
    let told = 0
    expect(applyOp(store, { kind: 'renameFolder', folderId: f.id, name: 'Older phone name', at: 3000 }, at(9000, () => { told++ }))).toEqual({ applied: true, kept: true })
    expect(store.folder(f.id)?.name).toBe('Desk name')
    expect(told).toBe(0)
    expect(changesSince(store, since, 100).changes).toEqual([])
    // the look was not touched here since 1000, so the phone's colour from 3000 stays beside the desk's name
    expect(applyOp(store, { kind: 'setFolderAppearance', folderId: f.id, icon: 'star', color: 'amber', at: 3000 }, at(9000, () => { told++ }))).toEqual({ applied: true })
    expect(store.folder(f.id)).toMatchObject({ name: 'Desk name', icon: 'star', color: 'amber' })
    expect(told).toBe(1)
    store.setFolderAppearance(f.id, { icon: 'flag', color: 'blue' }, 6000)
    expect(applyOp(store, { kind: 'setFolderAppearance', folderId: f.id, icon: 'heart', color: 'rose', at: 5999 }, at(9000))).toEqual({ applied: true, kept: true })
    expect(store.folder(f.id)).toMatchObject({ icon: 'flag', color: 'blue' })
    expect(applyOp(store, { kind: 'setFolderAppearance', folderId: f.id, icon: 'heart', color: 'rose', at: 6000 }, at(9000))).toEqual({ applied: true })
    expect(store.folder(f.id)).toMatchObject({ name: 'Desk name', icon: 'heart', color: 'rose' })
    expect(applyOp(store, { kind: 'renameFolder', folderId: f.id, name: 'Same moment', at: 4000 }, at(9000))).toEqual({ applied: true })
    expect(store.folder(f.id)?.name).toBe('Same moment')
  })

  it('a change made on this computer is remembered at the time it was made, and a change that changes nothing is none', () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1000)
    try {
      const f = store.createFolder('Fruit')
      expect(store.folderChangedAt(f.id)).toEqual({ name: 1000, appearance: 1000 })
      clock.mockReturnValue(2000)
      store.renameFolder(f.id, 'Fruit')
      store.setFolderAppearance(f.id, { icon: 'folder', color: 'default' })
      expect(store.folderChangedAt(f.id)).toEqual({ name: 1000, appearance: 1000 })
      store.renameFolder(f.id, 'Vegetables')
      clock.mockReturnValue(3000)
      store.setFolderAppearance(f.id, { icon: 'folder', color: 'green' })
      expect(store.folderChangedAt(f.id)).toEqual({ name: 2000, appearance: 3000 })
      // the phone's rename from before the one made here is dropped
      expect(applyOp(store, { kind: 'renameFolder', folderId: f.id, name: 'Phone name', at: 1500 }, at(9000))).toEqual({ applied: true, kept: true })
      expect(store.folder(f.id)?.name).toBe('Vegetables')
    } finally { clock.mockRestore() }
  })

  it('a time later than this computer\'s clock counts as now', () => {
    const f = folder(1000)
    expect(applyOp(store, { kind: 'renameFolder', folderId: f.id, name: 'From the future', at: 8_000_000 }, at(5000))).toEqual({ applied: true })
    expect(store.folderChangedAt(f.id)?.name).toBe(5000)
    // so a rename made here a moment later still wins over the phone's next one from before it
    store.renameFolder(f.id, 'Desk name', 6000)
    expect(applyOp(store, { kind: 'renameFolder', folderId: f.id, name: 'Phone again', at: 5500 }, at(7000))).toEqual({ applied: true, kept: true })
    applyOp(store, { kind: 'createFolder', folderId: ID, name: 'Made ahead', icon: 'folder', color: 'default', at: 8_000_000 }, at(7000))
    expect(store.folder(ID)?.createdAt).toBe(7000)
    expect(store.folderChangedAt(ID)).toEqual({ name: 7000, appearance: 7000 })
  })

  it('deleteFolder beats a change made here, even a later one, and leaves the meetings', () => {
    const f = folder(1000)
    const m = store.createMeeting({ ...base, title: 'Melon', startedAt: 1000 })
    store.addToFolder(f.id, m.id)
    store.renameFolder(f.id, 'Renamed after the delete', 4000)
    const since = head()
    let told = 0
    expect(applyOp(store, { kind: 'deleteFolder', folderId: f.id, at: 2000 }, at(9000, () => { told++ }))).toEqual({ applied: true })
    expect(store.folder(f.id)).toBeUndefined()
    expect(store.meeting(m.id)).toMatchObject({ title: 'Melon' })
    expect(told).toBe(1)
    expect(changesSince(store, since, 100).changes).toContainEqual({ entity: 'folder', id: f.id, deleted: true })
    // sent again, or for a folder deleted here already
    expect(applyOp(store, { kind: 'deleteFolder', folderId: f.id, at: 2000 }, at(9000, () => { told++ }))).toEqual({ applied: true })
    expect(told).toBe(1)
    // a change to it, or a meeting put into it, is dropped
    expect(() => applyOp(store, { kind: 'renameFolder', folderId: f.id, name: 'Late', at: 9000 }, at(9000))).toThrow('gone')
    expect(() => applyOp(store, { kind: 'setFolderAppearance', folderId: f.id, icon: 'star', color: 'amber', at: 9000 }, at(9000))).toThrow('gone')
    expect(() => applyOp(store, { kind: 'addToFolder', meetingId: m.id, folderId: f.id }, deps())).toThrow('gone')
  })

  it('refuses a blank name, an icon or colour it does not know, and an id that is not a lowercase UUID', () => {
    const f = folder(1000)
    const make = { kind: 'createFolder' as const, folderId: ID, name: 'Phone folder', icon: 'rocket', color: 'teal', at: 3000 }
    for (const op of [{ ...make, name: ' \n ' }, { ...make, name: undefined }, { ...make, icon: 'unicorn' }, { ...make, color: 'chartreuse' }, { ...make, color: undefined },
      { ...make, folderId: ID.toUpperCase() }, { ...make, folderId: 'my-folder' }, { ...make, at: Number.NaN }]) {
      expect(() => applyOp(store, op, at(9000))).toThrow('bad-op')
    }
    expect(store.folder(ID)).toBeUndefined()
    expect(() => applyOp(store, { kind: 'renameFolder', folderId: f.id, name: '   ', at: 3000 }, at(9000))).toThrow('bad-op')
    expect(() => applyOp(store, { kind: 'setFolderAppearance', folderId: f.id, icon: 'star', color: 'gold', at: 3000 }, at(9000))).toThrow('bad-op')
    expect(() => applyOp(store, { kind: 'setFolderAppearance', folderId: f.id, icon: 'star', at: 3000 }, at(9000))).toThrow('bad-op')
    expect(store.folder(f.id)).toMatchObject({ name: 'Fruit', icon: 'folder', color: 'default' })
  })

  it('the rule: the later change wins, the same moment goes to the phone, and a delete always wins', () => {
    for (const what of ['name', 'look'] as const) {
      expect(phoneFolderEditWins(what, 2000, 1000)).toBe(true)
      expect(phoneFolderEditWins(what, 1000, 1000)).toBe(true)
      expect(phoneFolderEditWins(what, 999, 1000)).toBe(false)
    }
    expect(phoneFolderEditWins('delete', 1, 1000)).toBe(true)
  })
})
