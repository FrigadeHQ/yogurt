import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { hookNotes } from '../src/main/notes'
import { enhance, enhancePrompt, FOLLOW_UP_HEAD, type Llm } from '../src/main/notes/enhance'
import { createQueue } from '../src/main/notes/queue'
import { withoutEmpty, writtenSteps } from '../src/main/notes/templates'
import { parseTemplateChoice, TEMPLATE_CHOICE_HEAD, templateChoicePrompt } from '../src/main/notes/chooseTemplate'
import { templatePick } from '../src/main/ipcArgs'
import { openStore } from '../src/main/store'
import { seriesOf } from '../src/shared/calendarIdentity'
import { BUILT_IN_TEMPLATES, builtInTemplate, checkTemplate, MAX_TEXT, savedTemplates, templatesOf, templateText, templateWhen, type Template } from '../src/shared/summaryTemplates'
import type { NoteView } from '../src/shared/types'
import type { Meeting } from '../src/main/store'

const maya = { name: 'Maya Chen', email: 'maya@acme.example' }
const builtIn = (id: string) => builtInTemplate(id)!
/** one the person made */
const board: Template = { id: 'board', name: 'Board', custom: true, text: 'Split this into votes and money.\n\nFinish with next steps.', when: 'The board meets and votes.' }
const cleanup: Array<() => unknown> = []
afterEach(async () => { for (const fn of cleanup.splice(0).reverse()) await fn() })

describe('templates as they are saved', () => {
  it('keeps only what differs from the built-in ones, and reads it back', () => {
    expect(savedTemplates(BUILT_IN_TEMPLATES)).toEqual([])
    const sales: Template = { ...builtIn('sales'), text: 'Only their wishes.', changed: true }
    const all = [...BUILT_IN_TEMPLATES.map((x) => (x.id === 'sales' ? sales : x)), board], saved = savedTemplates(all)
    expect(saved.map((x) => x.id)).toEqual(['sales', 'board'])
    expect(templatesOf(JSON.parse(JSON.stringify(saved)))).toEqual(all)
  })
  it('keeps that a built-in one was deleted, but never General, and does not offer it to the AI', () => {
    const left = BUILT_IN_TEMPLATES.filter((x) => x.id !== 'sales'), saved = savedTemplates(left)
    expect(saved).toEqual([{ id: 'sales', deleted: true }])
    expect(templatesOf([...saved, { id: 'general', deleted: true }])).toEqual(left)
    const prompt = templateChoicePrompt({ templates: left, title: '', attendees: [] })
    expect(prompt).toContain('"Interview"')
    expect(prompt).not.toContain('"Sales call"')
  })
  it('leaves out what it cannot read, and never loses a built-in one', () => {
    const bad = [null, 1, { id: '../x' }, { id: 'sales' }, { id: 'sales', text: ' ' }, { id: 'mine', name: 'Mine' }, { id: 'mine', name: 'Mine', sections: [{ key: 'toString' }] }, { id: 'mine', name: 'Mine', text: 'A', when: 1 }]
    for (const odd of [undefined, null, 'x', {}, bad]) expect(templatesOf(odd)).toEqual(BUILT_IN_TEMPLATES)
  })
  it('says why one cannot be saved, and keeps the paragraphs of its text', () => {
    const check = (o: object) => checkTemplate({ name: 'New', text: 'Votes.', ...o }, [...BUILT_IN_TEMPLATES, board], (x) => x)
    expect(check({ name: ' ' }).problem).toBe('name')
    expect(check({ name: 'sales CALL' }).problem).toBe('name-taken')
    for (const text of ['', ' \n\t ', undefined]) expect(check({ text }).problem).toBe('text')
    // nor can a built-in one be left with nothing to go by
    expect(check({ id: 'sales', text: '\n' }).problem).toBe('text')
    expect(check({ text: 'x'.repeat(MAX_TEXT + 1) }).problem).toBe('invalid')
    expect(check({ when: 'x'.repeat(301) }).problem).toBe('invalid')
    expect(check({ id: 'gone' }).problem).toBe('invalid')
    // a built-in one keeps its name
    expect(check({ id: 'general', name: 'Mine' }).template).toMatchObject({ id: 'general', name: 'General', text: 'Votes.' })
    expect(check({ text: ' Votes:\r\n- who \r\n\n\n\u0000Money ', when: ' The board\nmeets. ' }).template)
      .toMatchObject({ text: 'Votes:\n- who\n\nMoney', when: 'The board meets.' })
  })
})

describe('templates saved as a list of sections', () => {
  const read = (saved: object) => { const id = (saved as { id: string }).id; return templatesOf([saved]).find((x) => x.id === id)! }
  it('gives a built-in one whose sections were left alone the text it has now', () => {
    expect(read({ id: 'sales', sections: [{ key: 'needs' }, { key: 'objections' }, { key: 'budget' }, { key: 'buying' }, { key: 'steps' }] })).toEqual(builtIn('sales'))
    const general = read({ id: 'general', sections: [{ key: 'steps' }], when: 'Everything else.' })
    expect(general).toEqual({ ...builtIn('general'), when: 'Everything else.', changed: true })
    expect(templateText(general)).toBe(templateText(builtIn('general')))
  })
  it('turns their own into text with every name and line, in order', () => {
    expect(read({ id: 'board', name: 'Board', sections: [{ title: 'Votes', about: 'What was voted on.' }, { title: 'Guests', about: '' }, { key: 'quotes', about: 'One line.' }, { key: 'steps' }], when: 'The board meets.' })).toEqual({
      id: 'board', name: 'Board', custom: true, when: 'The board meets.',
      text: 'Split this into these sections, in this order:\nVotes: What was voted on.\nGuests\nQuotes: One line.\nNext steps: what someone said they would do after the meeting, with a name and date for each.',
    })
  })
  it('keeps the fuller words the model was given for a section that was only renamed', () => {
    expect(read({ id: 'one-on-one', sections: [{ key: 'feedback', title: 'Praise' }] }))
      .toMatchObject({ changed: true, text: expect.stringMatching(/^This is a 1:1 between two people\. .*\nPraise: feedback one of them gave the other, praise or criticism, .* is not feedback\.$/s) })
  })
  it('keeps the topics of General and the people of a standup', () => {
    const topics = templateText(builtIn('general')).split('\n\n').slice(0, -1).join('\n\n')
    expect(topics).toContain('a section for each topic')
    expect(read({ id: 'general', sections: [] }).text).toBe(topics)
    expect(read({ id: 'general', sections: [{ title: 'Votes', about: 'Who voted.' }] }).text).toBe(`${topics}\n\nAfter the topics, add these sections, in this order:\nVotes: Who voted.`)
    const standup = read({ id: 'standup', sections: [{ key: 'done' }, { title: 'Mood', about: 'How they feel.' }] }).text!
    for (const x of ['a section for each person', 'Done: what they finished or worked on.\nMood: How they feel.', 'called “Team”']) expect(standup).toContain(x)
  })
  it('has room for the longest one the form could make', () => {
    const longest = Array.from({ length: 12 }, () => ({ title: 'T'.repeat(60), about: 'a'.repeat(240) }))
    for (const x of [{ id: 'mine', name: 'Mine' }, { id: 'general' }, { id: 'standup' }]) expect(read({ ...x, sections: longest }).text!.match(/a{240}/g)).toHaveLength(12)
  })
  it('is saved as text from the next change on', () => {
    const [saved] = savedTemplates(templatesOf([{ id: 'board', name: 'Board', sections: [{ title: 'Votes' }] }]))
    expect(saved).toEqual({ id: 'board', name: 'Board', text: 'Split this into these sections, in this order:\nVotes' })
  })
})

describe('the prompts', () => {
  const base = { title: 'Sync', attendees: [maya], mine: '- ship Tuesday', transcript: 'You: Hi.\nMaya Chen: Hello.', language: 'English' }
  it('is general without a template', () => expect(enhancePrompt({ ...base, template: builtIn('general') })).toBe(enhancePrompt(base)))
  it.each([...BUILT_IN_TEMPLATES, board].map((x) => [x.id, x] as const))('gives the model the text of %s as it is, after the same transcript and the rules of every summary', (_id, template) => {
    const prompt = enhancePrompt({ ...base, template })
    // read into the model during the meeting, so it must start the same
    expect(prompt.startsWith(enhancePrompt(base).split('How to write them')[0])).toBe(true)
    expect(templateText(template)).toBeTruthy()
    expect(prompt).toContain(`\n<instructions>\n${templateText(template)}\n</instructions>\n`)
    for (const rule of ['Never make anything up', 'Leave out any heading the transcript has nothing for', 'Markdown only']) expect(prompt).toContain(rule)
  })
  it('hides nothing about one template: apart from its text, only the list of what people will do differs', () => {
    const rest = (template: Template) => enhancePrompt({ ...base, template }).replace(templateText(template), '')
    const same = ['general', 'sales', 'interview', 'customer', 'planning', 'retro'].map((id) => rest(builtIn(id)))
    expect(new Set(same).size).toBe(1)
    expect(rest(builtIn('standup'))).toBe(rest(builtIn('research')))
    expect(rest(builtIn('one-on-one')).replaceAll('## Commitments', '## Next steps')).toBe(same[0])
  })
  it('says in General\'s text that it starts with a section for each topic', () => {
    expect(templateText(builtIn('general'))).toMatch(/^Start with a section for each topic/)
    expect(templateText(builtIn('general'))).toMatch(/Finish with next steps: who will do what, and by when\.$/)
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
  it('tells the groups of a template of theirs by the points under them', () => {
    const mine: Template = { ...board, text: 'A section for each person.' }
    expect(withoutEmpty('## Maya\n- **Wins**\n  - Shipped.\n- **Risks**\n## Bo\n- **Wins**\n- **Risks:** none', mine)).toBe('## Maya\n- **Wins**\n  - Shipped.')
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
  it('looks again for a list of what people will do that they named themselves, and not when there is none', async () => {
    const mine: Template = { ...board, text: 'First the votes. Then who does what.' }
    const { md, prompts } = await run(mine, ['## Votes\n- Passed.\n## Who does what\n- **Maya:** Send it.', '## Who does what\n- **Maya:** Send it by Friday.\n- **You:** Review it.'])
    expect(prompts[1].startsWith(FOLLOW_UP_HEAD)).toBe(true)
    expect(prompts[1]).toContain('"## Who does what"')
    expect(md).toBe('## Votes\n- Passed.\n\n## Who does what\n- **Maya:** Send it by Friday.\n- **You:** Review it.')
    expect((await run(mine, ['## Votes\n- Passed.'])).prompts).toHaveLength(1)
  })
  it.each(['Only the votes, no next steps.', 'Votes. Leave out the action items.', 'Votes. Don’t include any next steps.'])('asks for no next steps when the text says so: %s', async (text) => {
    const { prompts } = await run({ ...board, text }, ['## Votes\n- Passed.'])
    expect(prompts).toHaveLength(1)
    expect(prompts[0]).not.toContain('- **<Name>:** <task>')
  })
  it('never takes the groups of a person for next steps', async () => {
    const people = '## Maya\n- **Done:** Exports.\n- **Next:** Call Acme.\n## Bo\n- **Done:** Docs.'
    expect(writtenSteps(people)).toBeUndefined()
    expect(writtenSteps('## Maya\n- **Done:** Exports.')).toBeUndefined()
    const { md, prompts } = await run({ ...board, text: 'A section per person: done, and next steps.' }, [people])
    expect(prompts).toHaveLength(1)
    expect(md).toBe(people)
  })
  it('keeps the paragraphs a template of theirs asks for', async () => {
    const { md } = await run({ ...board, text: 'One short paragraph on what happened.' }, ['Here is the summary:\n## What happened\nMaya shipped exports.\nBo will test them.'])
    expect(md).toBe('## What happened\nMaya shipped exports.\nBo will test them.')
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
    const silent: Template = { id: 'silent', name: 'Silent', custom: true, text: 'A.', when: '' }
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
    expect(prompts[1]).toContain(templateText(builtIn('research')))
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
    const wrong = await run((p) => (choosing(p) ? sure('1:1') : p.includes('This is a 1:1') ? '## Feedback\n- None' : '## Exports\n- Shipped.'))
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
    expect(s.prompts.at(-1)).toContain('This is a 1:1')
    // the picker names it while the summary is still being written
    expect(s.sent.find((v) => v.template)).toMatchObject({ template: 'one-on-one', enhanced: null })
    expect(s.notes.view(s.id)).toMatchObject({ template: 'one-on-one', suggestedTemplate: 'one-on-one' })
    s.answer(sure('Sales call'))
    await s.notes.writeAgain(s.id)
    expect(s.prompts.at(-1)).toContain('This is a 1:1')
    await s.notes.writeAgain(s.id, undefined, true, 'standup')
    expect(s.notes.view(s.id)).toMatchObject({ template: 'standup', suggestedTemplate: 'one-on-one', enhanced: '## Written 3\n- Exports shipped.' })
    await s.notes.writeAgain(s.id)
    expect(s.prompts.at(-1)).toContain('This is a standup')
    await s.notes.writeAgain(s.id, undefined, true, 'general')
    expect(s.prompts.at(-1)).toContain(templateText(builtIn('general')))
    expect(s.asked()).toBe(1)
  })
  it('can choose one of their own, and does not ask when one was picked for the first summary', async () => {
    const s = setup(), other = s.meet(null)
    s.answer(sure('Board'))
    await s.notes.writeAgain(s.id)
    expect(s.prompts.at(-1)).toContain(board.text)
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
    expect(s.prompts.at(-1)).toContain(templateText(builtIn('general')))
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
    expect(s.prompts.at(-1)).toContain(board.text)
    expect(s.asked()).toBe(1)
    // the latest pick counts, and one whose template is gone doesn't
    await s.notes.writeAgain(next, undefined, true, 'retro')
    expect(s.notes.view(s.meet('CAL:A:2026-09-15T09:00:00Z')).template).toBe('retro')
    await s.notes.writeAgain(next, undefined, true, 'board')
    s.settings(BUILT_IN_TEMPLATES)
    expect(s.notes.view(s.meet('CAL:A:2026-09-22T09:00:00Z')).template).toBeNull()
  })
  it('has the AI choose for a series whose built-in template was deleted, among the ones left', async () => {
    const s = setup('CAL:A:2026-09-01T09:00:00Z')
    await s.notes.writeAgain(s.id, undefined, true, 'sales')
    s.settings(templatesOf([{ id: 'sales', deleted: true }]))
    // what was written stays
    expect(s.notes.view(s.id).enhanced).toBe('## Written 1\n- Exports shipped.')
    const next = s.meet('CAL:A:2026-09-08T09:00:00Z')
    expect(s.notes.view(next)).toMatchObject({ template: null, suggestedTemplate: undefined })
    s.answer(sure('Sales call'))
    await s.stop(next)
    expect(s.asked()).toBe(1)
    expect(s.notes.view(next).template).toBe('general')
    s.answer(sure('Standup'))
    const later = s.meet('CAL:A:2026-09-15T09:00:00Z')
    await s.stop(later)
    expect(s.notes.view(later).template).toBe('standup')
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
    s.settings([...BUILT_IN_TEMPLATES, { ...board, text: 'Only the motions.' }])
    expect(s.notes.view(s.id)).toMatchObject({ template: 'board', enhanced: '## Written 1\n- Exports shipped.' })
    await s.notes.writeAgain(s.id)
    expect(s.prompts.at(-1)).toContain('Only the motions.')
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
