import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { hookNotes } from '../src/main/notes'
import { enhance, enhancePrompt, FOLLOW_UP_HEAD, type Llm } from '../src/main/notes/enhance'
import { createQueue } from '../src/main/notes/queue'
import { withoutEmpty } from '../src/main/notes/templates'
import { parseTemplateChoice, TEMPLATE_CHOICE_HEAD, templateChoicePrompt } from '../src/main/notes/chooseTemplate'
import { templatePick } from '../src/main/ipcArgs'
import { openStore } from '../src/main/store'
import { seriesOf } from '../src/shared/calendarIdentity'
import { BUILT_IN_TEMPLATES, builtInTemplate, checkTemplate, savedTemplates, sectionTitle, templatesOf, templateWhen, type Template } from '../src/shared/summaryTemplates'
import type { NoteView } from '../src/shared/types'
import type { Meeting } from '../src/main/store'

const maya = { name: 'Maya Chen', email: 'maya@acme.example' }
const builtIn = (id: string) => builtInTemplate(id)!
/** one the person made */
const board: Template = { id: 'board', name: 'Board', custom: true, layout: 'sections', sections: [{ title: 'Votes', about: 'What was voted on.' }, { key: 'steps' }], when: 'The board meets and votes.' }
const cleanup: Array<() => unknown> = []
afterEach(async () => { for (const fn of cleanup.splice(0).reverse()) await fn() })

describe('templates as they are saved', () => {
  it('keeps only what differs from the built-in ones, and reads it back', () => {
    expect(savedTemplates(BUILT_IN_TEMPLATES)).toEqual([])
    const sales: Template = { ...builtIn('sales'), sections: [{ key: 'needs', title: 'Wishes' }, { key: 'steps' }], changed: true }
    const all = [...BUILT_IN_TEMPLATES.map((x) => (x.id === 'sales' ? sales : x)), board], saved = savedTemplates(all)
    expect(saved.map((x) => x.id)).toEqual(['sales', 'board'])
    expect(templatesOf(JSON.parse(JSON.stringify(saved)))).toEqual(all)
  })
  it('leaves out what it cannot read, and never loses a built-in one', () => {
    const bad = [null, 1, { id: '../x' }, { id: 'sales' }, { id: 'mine', name: 'Mine', sections: [{ key: 'toString' }] }, { id: 'mine', name: 'Mine', sections: [{ title: 'A' }], when: 1 }]
    for (const odd of [undefined, null, 'x', {}, bad]) expect(templatesOf(odd)).toEqual(BUILT_IN_TEMPLATES)
  })
  it('says why one cannot be saved, and cleans what goes into a prompt', () => {
    const check = (o: object) => checkTemplate({ name: 'New', sections: [{ title: 'A' }], ...o }, [...BUILT_IN_TEMPLATES, board], (x) => x)
    expect(check({ name: ' ' }).problem).toBe('name')
    expect(check({ name: 'sales CALL' }).problem).toBe('name-taken')
    expect(check({ sections: [] }).problem).toBe('no-sections')
    expect(check({ sections: [{ title: ' ' }] }).problem).toBe('section-name')
    expect(check({ sections: [{ title: 'risks' }, { key: 'risks' }] }).problem).toBe('section-twice')
    expect(check({ when: 'x'.repeat(301) }).problem).toBe('invalid')
    expect(check({ id: 'gone' }).problem).toBe('invalid')
    // a built-in one keeps its name, and general may do with its topics alone
    expect(check({ id: 'general', name: 'Mine', sections: [] }).template).toMatchObject({ id: 'general', name: 'General', sections: [] })
    expect(check({ sections: [{ title: '## "Votes"\n', about: 'a\n# b' }], when: ' The board\nmeets. ' }).template)
      .toMatchObject({ sections: [{ title: 'Votes', about: 'a # b' }], when: 'The board meets.' })
  })
})

describe('the prompts', () => {
  const base = { title: 'Sync', attendees: [maya], mine: '- ship Tuesday', transcript: 'You: Hi.\nMaya Chen: Hello.', language: 'English' }
  it('leaves the general prompt as it was', () => expect(enhancePrompt({ ...base, template: builtIn('general') })).toBe(enhancePrompt(base)))
  it.each([['one-on-one', '"## Growth"', '**Blocked**'], ['standup', '**Blocked**', '"## Growth"']] as const)('asks for %s in its own shape, from the same transcript', (template, has, not) => {
    const prompt = enhancePrompt({ ...base, template: builtIn(template) })
    // read into the model during the meeting, so it must start the same
    const head = enhancePrompt(base).split('How to write them')[0]
    expect(prompt.startsWith(head)).toBe(true)
    expect(prompt).toContain(has)
    expect(prompt).not.toContain(not)
    expect(prompt).not.toContain('One "## " section per topic')
    expect(prompt).toContain('Never make anything up')
  })
  it.each(BUILT_IN_TEMPLATES.filter((x) => x.layout === 'sections').map((x) => [x.id, x] as const))('asks for every section of %s, in order', (_id, template) => {
    const prompt = enhancePrompt({ ...base, template }), at = template.sections.map((s) => prompt.indexOf(`  - "## ${sectionTitle(s)}"`))
    expect(at).not.toContain(-1)
    expect(at).toEqual([...at].sort((a, b) => a - b))
  })
  it('asks for the person\'s own sections in their own words', () => {
    const own = enhancePrompt({ ...base, template: board })
    expect(own).toContain('"## Votes": What was voted on.')
    expect(own).toContain('"## Next steps", last')
    const general = enhancePrompt({ ...base, template: { ...builtIn('general'), sections: [{ title: 'Votes', about: 'What was voted on.' }] } })
    expect(general).toContain('One "## " section per topic')
    expect(general).toContain('"## Votes": What was voted on.')
    expect(general).not.toContain('## Next steps')
  })
})

describe('withoutEmpty', () => {
  it('drops headings and labels with nothing under them', () => {
    expect(withoutEmpty('## Maya\n- **Done**\n  - Shipped exports.\n- **Next**\n- **Blocked**\n  - None.\n## Bo\n- **Done**\n  - N/A\n- **Blocked:** No blockers\n## Team\n- Freeze on Friday.', builtIn('standup')))
      .toBe('## Maya\n- **Done**\n  - Shipped exports.\n## Team\n- Freeze on Friday.')
    expect(withoutEmpty('## Their topics\n- Onboarding.\n## Feedback\nNot discussed in this meeting.\n## Growth\n- <point>\n## Commitments', builtIn('one-on-one'))).toBe('## Their topics\n- Onboarding.')
  })
  it('keeps what only looks empty', () => {
    const standup = '## Maya\n- **Blocked**\n  - Nothing ships until legal signs off.\n  - No feedback from Acme since Monday.\n- **Next**\n- Call Acme.'
    expect(withoutEmpty(standup, builtIn('standup'))).toBe(standup)
    const oneOnOne = '## Growth\n- **Leading onboarding**'
    expect(withoutEmpty(oneOnOne, builtIn('one-on-one'))).toBe(oneOnOne)
  })
})

describe('enhance', () => {
  const said = { id: 1, meetingId: 'm', track: 'them' as const, startMs: 0, endMs: 1000, text: 'I shipped exports.', speaker: 'Maya Chen' }
  const run = async (template: Template, replies: string[], mine = '') => {
    const prompts: string[] = []
    const llm: Llm = { contextSize: 32_000, count: async (xs) => xs.map((x) => x.length / 4), chat: async (prompt) => { prompts.push(prompt); return replies.shift() ?? 'NONE' } }
    return { prompts, md: await enhance({ meeting: { title: 'Sync', attendees: [maya] }, mine, segments: [said], language: 'en', template }, llm, () => {}) }
  }
  it('looks for commitments again after a 1:1, under their own heading', async () => {
    const { md, prompts } = await run(builtIn('one-on-one'), ['## Their topics\n- Exports.\n## Growth\n- None\n## Commitments\n- **You:** Send it.', '## Commitments\n- **You:** Send it.\n- **Maya:** Review it.'])
    expect(prompts[1].startsWith(FOLLOW_UP_HEAD)).toBe(true)
    expect(prompts[1]).toContain('"## Commitments"')
    expect(md).toBe('## Their topics\n- Exports.\n\n## Commitments\n- **You:** Send it.\n- **Maya:** Review it.')
  })
  it('adds no next steps to a standup, and keeps labels the person typed themselves', async () => {
    const { md, prompts } = await run(builtIn('standup'), ['## Maya Chen\n- **Done**\n  - Shipped exports.'], 'Done:\nBlocked:')
    expect(prompts).toHaveLength(1)
    expect(md).toBe('## Maya Chen\n- **Done**\n  - Shipped exports.')
  })
  it('adds no next steps to a template without them', async () => {
    const { md, prompts } = await run(builtIn('research'), ['## Pain points\n- Exports are slow.\n## Quotes\n- None'])
    expect(prompts).toHaveLength(1)
    expect(md).toBe('## Pain points\n- Exports are slow.')
  })
  it('fails rather than leave a blank summary', async () => {
    await expect(run(builtIn('one-on-one'), ['## Feedback\n- None'])).rejects.toThrow('Nothing in the meeting fits')
  })
})

/** what the model answers when asked to choose */
const sure = (template: string, confidence = 0.95) => JSON.stringify({ template, confidence })

describe('choosing the template', () => {
  const all = [...BUILT_IN_TEMPLATES, board]
  it('offers every template with when to use it, and leaves out one with no description', () => {
    const silent: Template = { id: 'silent', name: 'Silent', custom: true, layout: 'sections', sections: [{ title: 'A' }], when: '' }
    const prompt = templateChoicePrompt({ templates: [...all, silent], title: 'Q3 "votes"', attendees: [maya, { name: 'Blue room', email: 'c_1@resource.calendar.google.com' }] })
    const data = JSON.parse(prompt.slice(prompt.indexOf('{')))
    expect(data.templates).toEqual(all.map((x) => ({ name: x.name, when: templateWhen(x) })))
    expect(data.templates.every((x: { when: string }) => x.when)).toBe(true)
    expect(data.meeting).toEqual({ title: 'Q3 "votes"', invited: ['Maya Chen'] })
  })
  it('reads the answer, and is general when it is unsure or makes no sense', () => {
    expect(parseTemplateChoice(sure('User research'), all).id).toBe('research')
    expect(parseTemplateChoice('Sure:\n```json\n' + sure('board') + '\n```', all).id).toBe('board')
    for (const raw of [sure('Sales call', 0.5), sure('Sales call', 7), sure('Something else'), '{"template":"Sales call"}', 'Sales call', '', '[]', 'null'])
      expect(parseTemplateChoice(raw, all).id).toBe('general')
  })
  it('tells apart one of theirs named like a built-in one', () => {
    const twin: Template = { ...board, id: 'twin', name: 'Interview' }
    expect(templateChoicePrompt({ templates: [...all, twin], title: '', attendees: [] })).toContain('"Interview (2)"')
    expect(parseTemplateChoice(sure('Interview (2)'), [...all, twin]).id).toBe('twin')
    expect(parseTemplateChoice(sure('Interview'), [...all, twin]).id).toBe('interview')
  })

  const line = (i: number, text: string) => ({ id: i, meetingId: 'm', track: 'them' as const, startMs: i * 1000, endMs: i * 1000 + 900, text, speaker: i % 2 ? 'Maya Chen' : 'Bo Park' })
  const run = async (reply: (prompt: string) => string, segments = [line(1, 'I shipped exports.')], contextSize = 32_000, mine = '') => {
    const prompts: string[] = [], chosen: string[] = []
    const llm: Llm = { contextSize, count: async (xs) => xs.map((x) => Math.ceil(x.length / 4)), chat: async (prompt) => { prompts.push(prompt); return reply(prompt) } }
    const md = await enhance({ meeting: { title: 'Sync', attendees: [maya] }, mine, segments, language: 'en', choose: { templates: all, chosen: (x) => chosen.push(x.id) } }, llm, () => {})
    return { md, prompts, chosen }
  }
  const choosing = (prompt: string) => prompt.includes(TEMPLATE_CHOICE_HEAD)
  it('asks right after the transcript, before the summary, so the transcript is read once', async () => {
    const { prompts, chosen } = await run((p) => (choosing(p) ? sure('User research') : '## Pain points\n- Exports are slow.'))
    expect(chosen).toEqual(['research'])
    expect(prompts).toHaveLength(2)
    const read = prompts[0].slice(0, prompts[0].indexOf(TEMPLATE_CHOICE_HEAD))
    expect(read).toContain('Maya Chen: I shipped exports.\n</transcript>')
    expect(prompts[1].startsWith(read)).toBe(true)
    expect(prompts[1]).toContain('"## Pain points"')
  })
  it('chooses for a long meeting from the notes on its parts, and never asks for more than fits', async () => {
    const contextSize = 8000
    const { prompts, chosen } = await run((p) => (choosing(p) ? sure('Board') : p.includes('Write compact notes') ? '### Budget\n- The board voted.' : '## Votes\n- Passed.'),
      Array.from({ length: 400 }, (_, i) => line(i, `Point ${i} about the budget, which the board talked over at length before it voted.`)), contextSize)
    expect(chosen).toEqual(['board'])
    expect(prompts.find(choosing)).toContain('The board voted.')
    for (const p of prompts) expect(p.length / 4).toBeLessThan(contextSize)
  })
  it('goes by what they typed when nothing was said', async () => {
    const { prompts } = await run((p) => (choosing(p) ? sure('General') : '## Exports\n- Shipped.'), [], 32_000, 'Vote on the budget')
    expect(prompts[0]).toContain('"typedNotes":"Vote on the budget"')
  })
  it('writes a general one when choosing fails, or when nothing fits what was chosen', async () => {
    const failed = await run((p) => { if (choosing(p)) throw new Error('no answer'); return '## Exports\n- Shipped.' })
    expect(failed).toMatchObject({ chosen: ['general'], md: '## Exports\n- Shipped.' })
    const wrong = await run((p) => (choosing(p) ? sure('1:1') : p.includes('This was a 1:1') ? '## Feedback\n- None' : '## Exports\n- Shipped.'))
    expect(wrong).toMatchObject({ chosen: ['one-on-one', 'general'], md: '## Exports\n- Shipped.' })
  })
})

describe('the template of a note', () => {
  function setup(eventId: string | null = null) {
    const dir = mkdtempSync(join(tmpdir(), 'yogurt-templates-')), store = openStore(join(dir, 'yogurt.db'))
    const meet = (event: string | null) => {
      const m = store.createMeeting({ title: 'Weekly sync', startedAt: 1, endedAt: 2, eventId: event, app: null, attendees: [maya], state: 'done' })
      store.addSegments([{ meetingId: m.id, track: 'them', startMs: 0, endMs: 1000, text: 'I shipped exports.', speaker: 'Maya Chen' }])
      return m.id
    }
    const id = meet(eventId)
    const prompts: string[] = [], sent: NoteView[] = []
    let fail = false, templates: readonly Template[] = [...BUILT_IN_TEMPLATES, board], answer = sure('1:1'), asked = 0, stopped!: (m: Meeting) => void
    const llm: Llm = { contextSize: 32_000, count: async (xs) => xs.map((x) => x.length / 4), chat: async (prompt) => {
      if (prompt.includes(TEMPLATE_CHOICE_HEAD)) { asked++; return answer }
      if (fail) throw new Error('no model')
      if (!prompt.includes('Write the notes for this meeting')) return 'NONE'
      prompts.push(prompt); return `## Written ${prompts.length}\n- Exports shipped.`
    } }
    const notes = hookNotes({ store, queue: createQueue({ recording: () => false, smallMac: false }), model: { llm: async () => llm }, transcribed: async () => {}, language: () => 'en', onStop: (fn) => { stopped = fn }, send: (v) => sent.push(v), changed: () => {}, me: () => 'Eric Stone', templates: () => templates })
    cleanup.push(() => rmSync(dir, { recursive: true, force: true }), () => store.close(), () => notes.stopGists())
    return { store, id, meet, notes, prompts, sent, asked: () => asked, answer: (next: string) => { answer = next }, fail: (on: boolean) => { fail = on }, settings: (next: readonly Template[]) => { templates = next },
      stop: async (meeting: string) => { stopped(store.meeting(meeting)!); await notes.written(meeting) } }
  }
  it('has the AI choose for the first summary only, then stays with that or with the one picked', async () => {
    const s = setup()
    // nothing is claimed before it has read the meeting
    expect(s.notes.view(s.id)).toMatchObject({ template: null, suggestedTemplate: undefined })
    await s.notes.writeAgain(s.id)
    expect(s.prompts.at(-1)).toContain('This was a 1:1')
    // the picker names it while the summary is still being written
    expect(s.sent.find((v) => v.template)).toMatchObject({ template: 'one-on-one', enhanced: null })
    expect(s.notes.view(s.id)).toMatchObject({ template: 'one-on-one', suggestedTemplate: 'one-on-one' })
    s.answer(sure('Sales call'))
    await s.notes.writeAgain(s.id)
    expect(s.prompts.at(-1)).toContain('This was a 1:1')
    await s.notes.writeAgain(s.id, undefined, true, 'standup')
    expect(s.notes.view(s.id)).toMatchObject({ template: 'standup', suggestedTemplate: 'one-on-one', enhanced: '## Written 3\n- Exports shipped.' })
    await s.notes.writeAgain(s.id)
    expect(s.prompts.at(-1)).toContain('This was a standup')
    await s.notes.writeAgain(s.id, undefined, true, 'general')
    expect(s.prompts.at(-1)).not.toContain('This was a')
    expect(s.asked()).toBe(1)
  })
  it('can choose one of their own, and does not ask when one was picked for the first summary', async () => {
    const s = setup(), other = s.meet(null)
    s.answer(sure('Board'))
    await s.notes.writeAgain(s.id)
    expect(s.prompts.at(-1)).toContain('"## Votes"')
    await s.notes.writeAgain(other, undefined, true, 'general')
    expect(s.notes.view(other).template).toBe('general')
    expect(s.asked()).toBe(1)
  })
  it('chooses again when the meeting went on, unless one was picked by hand', async () => {
    const s = setup()
    await s.stop(s.id)
    expect(s.notes.view(s.id).template).toBe('one-on-one')
    s.answer(sure('Sales call'))
    await s.stop(s.id)
    expect(s.notes.view(s.id).template).toBe('sales')
    await s.notes.writeAgain(s.id, undefined, true, 'retro')
    await s.stop(s.id)
    expect(s.notes.view(s.id).template).toBe('retro')
    expect(s.asked()).toBe(2)
  })
  it('calls a summary from before templates general, also when it is written again', async () => {
    const s = setup()
    s.store.setNotes(s.id, { enhanced: '## Exports\n- Shipped.' })
    expect(s.notes.view(s.id).template).toBe('general')
    await s.notes.writeAgain(s.id)
    expect(s.prompts.at(-1)).not.toContain('This was a')
    expect(s.asked()).toBe(0)
  })
  it('keeps the old summary and its template when the new one fails', async () => {
    const s = setup()
    s.fail(true)
    await s.notes.writeAgain(s.id)
    expect(s.sent.at(-1)).toMatchObject({ status: 'failed', template: null })
    s.fail(false)
    await s.notes.writeAgain(s.id)
    s.fail(true)
    await s.notes.writeAgain(s.id, undefined, true, 'standup')
    expect(s.sent.some((v) => v.template === 'standup')).toBe(true)
    expect(s.sent.at(-1)).toMatchObject({ status: 'failed', template: 'one-on-one', enhanced: '## Written 1\n- Exports shipped.' })
  })
  it('remembers a pick for later meetings of the same series, and only those', async () => {
    const s = setup('CAL:A:2026-09-01T09:00:00Z')
    await s.notes.writeAgain(s.id)
    // one the AI chose is not a pick
    expect(s.store.seriesTemplate('CAL:A')).toBeUndefined()
    await s.notes.writeAgain(s.id, undefined, true, 'board')
    const next = s.meet('CAL:A:2026-09-08T09:00:00Z')
    expect(s.notes.view(next)).toMatchObject({ template: 'board', suggestedTemplate: 'board' })
    for (const event of ['CAL:B:2026-09-08T09:00:00Z', null]) expect(s.notes.view(s.meet(event)).template).toBeNull()
    await s.stop(next)
    expect(s.prompts.at(-1)).toContain('"## Votes"')
    expect(s.asked()).toBe(1)
    // the latest pick counts, and one whose template is gone doesn't
    await s.notes.writeAgain(next, undefined, true, 'retro')
    expect(s.notes.view(s.meet('CAL:A:2026-09-15T09:00:00Z')).template).toBe('retro')
    await s.notes.writeAgain(next, undefined, true, 'board')
    s.settings(BUILT_IN_TEMPLATES)
    expect(s.notes.view(s.meet('CAL:A:2026-09-22T09:00:00Z')).template).toBeNull()
  })
  it('does not remember a pick whose summary was never written', async () => {
    const s = setup('CAL:A:2026-09-01T09:00:00Z')
    s.fail(true)
    await s.notes.writeAgain(s.id, undefined, true, 'board')
    expect(s.store.seriesTemplate('CAL:A')).toBeUndefined()
  })
  it('leaves a written summary alone when its template is edited or deleted, until it is written again', async () => {
    const s = setup()
    s.answer(sure('Board'))
    await s.notes.writeAgain(s.id)
    s.settings([...BUILT_IN_TEMPLATES, { ...board, sections: [{ title: 'Motions' }] }])
    expect(s.notes.view(s.id)).toMatchObject({ template: 'board', enhanced: '## Written 1\n- Exports shipped.' })
    await s.notes.writeAgain(s.id)
    expect(s.prompts.at(-1)).toContain('"## Motions"')
    s.settings(BUILT_IN_TEMPLATES)
    expect(s.notes.view(s.id)).toMatchObject({ template: 'general', enhanced: '## Written 2\n- Exports shipped.' })
    expect(s.prompts).toHaveLength(2)
  })
})

it('tells the series from the calendar id of one meeting in it', () => {
  expect(seriesOf('CAL:A:2026-09-01T09:00:00Z')).toBe('CAL:A')
  expect(seriesOf('CAL:A:2026-09-08T09:00:00Z')).toBe('CAL:A')
  for (const none of [null, undefined, '', 'one-off']) expect(seriesOf(none)).toBeUndefined()
})

it('takes only a known template from the window', () => {
  expect(templatePick(undefined, BUILT_IN_TEMPLATES)).toBeUndefined()
  expect(templatePick('standup', BUILT_IN_TEMPLATES)).toBe('standup')
  expect(templatePick('board', [...BUILT_IN_TEMPLATES, board])).toBe('board')
  for (const odd of [null, '', 'board', {}, 1]) expect(templatePick(odd, BUILT_IN_TEMPLATES)).toBeNull()
})
