import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { hookNotes } from '../src/main/notes'
import { enhance, enhancePrompt, FOLLOW_UP_HEAD, type Llm } from '../src/main/notes/enhance'
import { createQueue } from '../src/main/notes/queue'
import { withoutEmpty } from '../src/main/notes/templates'
import { templatePick } from '../src/main/ipcArgs'
import { openStore } from '../src/main/store'
import { suggestTemplate } from '../src/shared/summaryTemplates'
import type { NoteView } from '../src/shared/types'

const eric = { name: 'Eric Stone', email: 'eric@acme.example' }, maya = { name: 'Maya Chen', email: 'maya@acme.example' }, bo = { name: 'Bo Park', email: 'bo@acme.example' }
const cleanup: Array<() => unknown> = []
afterEach(async () => { for (const fn of cleanup.splice(0).reverse()) await fn() })

describe('suggestTemplate', () => {
  const suggest = (title: string, attendees = [eric, maya], ownEmail: string | null = eric.email) => suggestTemplate({ title, attendees, ownEmail }, 'Eric Stone')
  it.each(['1:1 with Maya', 'Maya 1-1', 'Weekly 1on1', '1-on-1: Maya', 'One-on-one', 'Maya / Eric', 'Eric <> Maya weekly sync'])('takes "%s" for a 1:1', (title) => expect(suggest(title)).toBe('one-on-one'))
  it.each(['Daily standup', 'Stand-up', 'Growth team stand up', 'Daily scrum', 'Daily'])('takes "%s" for a standup', (title) => expect(suggest(title, [eric, maya, bo])).toBe('standup'))
  it.each(['Weekly sync', 'Budget 11:15', 'Review 1-1-2026', 'Understanding churn', 'Daily metrics review', 'Maya onboarding', 'Meeting', ''])('leaves "%s" general', (title) => expect(suggest(title)).toBe('general'))
  it('needs two people for a 1:1, and never takes two companies meeting for one by their names alone', () => {
    expect(suggest('1:1 training', [eric, maya, bo])).toBe('general')
    expect(suggest('Maya / Eric', [eric, maya, bo])).toBe('general')
    expect(suggest('Maya / Eric', [eric, { ...maya, email: 'maya@client.example' }])).toBe('general')
    // a booked room is nobody, and an invite that doesn't say which one is you still has two
    expect(suggest('1:1', [eric, maya, { name: 'Blue room', email: 'c_1@resource.calendar.google.com' }])).toBe('one-on-one')
    expect(suggestTemplate({ title: '1:1', attendees: [eric, maya] })).toBe('one-on-one')
  })
})

describe('the prompts', () => {
  const base = { title: 'Sync', attendees: [maya], mine: '- ship Tuesday', transcript: 'You: Hi.\nMaya Chen: Hello.', language: 'English' }
  it('leaves the general prompt as it was', () => expect(enhancePrompt({ ...base, template: 'general' })).toBe(enhancePrompt(base)))
  it.each([['one-on-one', '"## Growth"', '**Blocked**'], ['standup', '**Blocked**', '"## Growth"']] as const)('asks for %s in its own shape, from the same transcript', (template, has, not) => {
    const prompt = enhancePrompt({ ...base, template })
    // read into the model during the meeting, so it must start the same
    const head = enhancePrompt(base).split('How to write them')[0]
    expect(prompt.startsWith(head)).toBe(true)
    expect(prompt).toContain(has)
    expect(prompt).not.toContain(not)
    expect(prompt).not.toContain('One "## " section per topic')
    expect(prompt).toContain('Never make anything up')
  })
})

describe('withoutEmpty', () => {
  it('drops headings and labels with nothing under them', () => {
    expect(withoutEmpty('## Maya\n- **Done**\n  - Shipped exports.\n- **Next**\n- **Blocked**\n  - None.\n## Bo\n- **Done**\n  - N/A\n- **Blocked:** No blockers\n## Team\n- Freeze on Friday.', 'standup'))
      .toBe('## Maya\n- **Done**\n  - Shipped exports.\n## Team\n- Freeze on Friday.')
    expect(withoutEmpty('## Their topics\n- Onboarding.\n## Feedback\nNot discussed in this meeting.\n## Growth\n- <point>\n## Commitments', 'one-on-one')).toBe('## Their topics\n- Onboarding.')
  })
  it('keeps what only looks empty', () => {
    const standup = '## Maya\n- **Blocked**\n  - Nothing ships until legal signs off.\n  - No feedback from Acme since Monday.\n- **Next**\n- Call Acme.'
    expect(withoutEmpty(standup, 'standup')).toBe(standup)
    const oneOnOne = '## Growth\n- **Leading onboarding**'
    expect(withoutEmpty(oneOnOne, 'one-on-one')).toBe(oneOnOne)
  })
})

describe('enhance', () => {
  const said = { id: 1, meetingId: 'm', track: 'them' as const, startMs: 0, endMs: 1000, text: 'I shipped exports.', speaker: 'Maya Chen' }
  const run = async (template: 'one-on-one' | 'standup', replies: string[], mine = '') => {
    const prompts: string[] = []
    const llm: Llm = { contextSize: 32_000, count: async (xs) => xs.map((x) => x.length / 4), chat: async (prompt) => { prompts.push(prompt); return replies.shift() ?? 'NONE' } }
    return { prompts, md: await enhance({ meeting: { title: 'Sync', attendees: [maya] }, mine, segments: [said], language: 'en', template }, llm, () => {}) }
  }
  it('looks for commitments again after a 1:1, under their own heading', async () => {
    const { md, prompts } = await run('one-on-one', ['## Their topics\n- Exports.\n## Growth\n- None\n## Commitments\n- **You:** Send it.', '## Commitments\n- **You:** Send it.\n- **Maya:** Review it.'])
    expect(prompts[1].startsWith(FOLLOW_UP_HEAD)).toBe(true)
    expect(prompts[1]).toContain('"## Commitments"')
    expect(md).toBe('## Their topics\n- Exports.\n\n## Commitments\n- **You:** Send it.\n- **Maya:** Review it.')
  })
  it('adds no next steps to a standup, and keeps labels the person typed themselves', async () => {
    const { md, prompts } = await run('standup', ['## Maya Chen\n- **Done**\n  - Shipped exports.'], 'Done:\nBlocked:')
    expect(prompts).toHaveLength(1)
    expect(md).toBe('## Maya Chen\n- **Done**\n  - Shipped exports.')
  })
  it('fails rather than leave a blank summary', async () => {
    await expect(run('one-on-one', ['## Feedback\n- None'])).rejects.toThrow('Nothing in the meeting fits')
  })
})

describe('the template of a note', () => {
  function setup(title = '1:1 with Maya') {
    const dir = mkdtempSync(join(tmpdir(), 'yogurt-templates-')), store = openStore(join(dir, 'yogurt.db'))
    const m = store.createMeeting({ title, startedAt: 1, endedAt: 2, eventId: null, app: null, attendees: [maya], state: 'done' })
    store.addSegments([{ meetingId: m.id, track: 'them', startMs: 0, endMs: 1000, text: 'I shipped exports.', speaker: 'Maya Chen' }])
    const prompts: string[] = [], sent: NoteView[] = []
    let fail = false
    const llm: Llm = { contextSize: 32_000, count: async (xs) => xs.map((x) => x.length / 4), chat: async (prompt) => {
      if (fail) throw new Error('no model')
      if (!prompt.includes('Write the notes for this meeting')) return 'NONE'
      prompts.push(prompt); return `## Written ${prompts.length}\n- Exports shipped.`
    } }
    const notes = hookNotes({ store, queue: createQueue({ recording: () => false, smallMac: false }), model: { llm: async () => llm }, transcribed: async () => {}, language: () => 'en', onStop: () => {}, send: (v) => sent.push(v), changed: () => {}, me: () => 'Eric Stone' })
    cleanup.push(() => rmSync(dir, { recursive: true, force: true }), () => store.close(), () => notes.stopGists())
    return { store, id: m.id, notes, prompts, sent, fail: (on: boolean) => { fail = on } }
  }
  it('writes the first summary in the suggested one, then in the one picked, and stays with it', async () => {
    const s = setup()
    expect(s.notes.view(s.id)).toMatchObject({ template: 'one-on-one', suggestedTemplate: 'one-on-one' })
    await s.notes.writeAgain(s.id)
    expect(s.prompts.at(-1)).toContain('This was a 1:1')
    await s.notes.writeAgain(s.id, undefined, true, 'standup')
    expect(s.prompts.at(-1)).toContain('This was a standup')
    expect(s.notes.view(s.id)).toMatchObject({ template: 'standup', suggestedTemplate: 'one-on-one', enhanced: '## Written 2\n- Exports shipped.' })
    // Regenerate, and a rename, keep it
    s.store.updateMeeting(s.id, { title: 'Budget' })
    await s.notes.writeAgain(s.id)
    expect(s.prompts.at(-1)).toContain('This was a standup')
    await s.notes.writeAgain(s.id, undefined, true, 'general')
    expect(s.prompts.at(-1)).not.toContain('This was a')
    expect(s.store.meeting(s.id)?.summaryTemplate).toBe('general')
  })
  it('calls a summary from before templates general, and only suggests another', async () => {
    const s = setup()
    s.store.setNotes(s.id, { enhanced: '## Exports\n- Shipped.' })
    expect(s.notes.view(s.id)).toMatchObject({ template: 'general', suggestedTemplate: 'one-on-one' })
    await s.notes.writeAgain(s.id)
    expect(s.prompts.at(-1)).not.toContain('This was a 1:1')
  })
  it('keeps the old summary and its template when the new one fails', async () => {
    const s = setup('Budget')
    await s.notes.writeAgain(s.id)
    s.fail(true)
    await s.notes.writeAgain(s.id, undefined, true, 'standup')
    expect(s.sent.some((v) => v.template === 'standup')).toBe(true)
    expect(s.sent.at(-1)).toMatchObject({ status: 'failed', template: 'general', enhanced: '## Written 1\n- Exports shipped.' })
  })
})

it('takes only a known template from the window', () => {
  expect(templatePick(undefined)).toBeUndefined()
  expect(templatePick('standup')).toBe('standup')
  for (const odd of [null, '', 'retro', {}, 1]) expect(templatePick(odd)).toBeNull()
})
