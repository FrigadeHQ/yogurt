import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { enhance, markMine, type EnhanceInput, type Llm } from '../src/main/notes/enhance'
import { keepsEverything } from '../src/main/notes/polish'
import { structuredNotes } from '../src/main/notes/structured'
import { noteNumbers, sourceNumbers, UNHEARD, verifyNotes } from '../src/main/notes/verify'
import { appleLlm } from '../src/main/notesAi/apple'
import { notesAiFailed } from '../src/main/notesAi/error'
import { createNotesRouter } from '../src/main/notesAi/router'

afterEach(() => vi.restoreAllMocks())

describe('structuredNotes', () => {
  const raw = JSON.stringify({
    topics: [{ title: 'Pricing', points: ['Pro plan goes to $29'], decisions: ['Raise it in May', 'None'] }, { title: 'Empty', points: [], decisions: [] }],
    nextSteps: [{ owner: 'Sam', task: 'Post the roles.', due: 'Friday' }, { owner: '', task: 'Book the room', due: '' }, { owner: 'Al', task: 'none', due: '' }],
  })

  it('writes the same Markdown as the other models', () => {
    expect(structuredNotes(raw, '##')).toBe('## Pricing\n- Pro plan goes to $29\n- Decided: Raise it in May\n## Next steps\n- **Sam:** Post the roles, by Friday\n- Book the room')
  })

  it('leaves out a next step that only repeats a point', () => {
    const r = JSON.stringify({ topics: [{ title: 'A', points: ['The plan goes to 29 dollars.'], decisions: [] }], nextSteps: [{ owner: 'Alex', task: 'The plan goes to 29 dollars', due: '' }] })
    expect(structuredNotes(r, '##')).toBe('## A\n- The plan goes to 29 dollars.')
  })

  it('is nothing for an answer in another shape, such as the local model\'s Markdown', () => {
    expect(structuredNotes('## Pricing\n- x', '##')).toBeUndefined()
    expect(structuredNotes('{"a":1}', '##')).toBeUndefined()
    expect(structuredNotes('null', '##')).toBeUndefined()
  })
})

describe('numbers', () => {
  it('reads them from digits and from English words', () => {
    const n = sourceNumbers('We need forty eight thousand, about 40 percent, $29 and ninety nine point nine. A couple of weeks, April second. 1,200 seats.')
    for (const k of ['48000', '40', '29', '99.9', '2', '1200']) expect(n.has(k), k).toBe(true)
  })

  it('scales what a note writes, and leaves names like Q3 alone', () => {
    expect(noteNumbers('$48k in Q3, 1,200 seats and v2')).toEqual(['48000', '1200'])
  })
})

describe('verifyNotes', () => {
  const source = { text: 'Sam: The pro plan is 29 dollars from March 14. I will post the roles by Friday.\nPriya: Cloud spend stays under 48 thousand.', people: ['Alex Kim', 'José'] }
  const mark = (line: string) => `${line} ${UNHEARD}`

  it('keeps what the transcript says', () => {
    const md = '## Pricing\n- Pro plan is $29 from March 14\n- Cloud under $48k\n## Next steps\n- **Sam:** post the roles, by Friday\n- **Alex:** review\n- **Jose:** test'
    expect(verifyNotes(md, source, true)).toEqual({ md, marked: 0, unnamed: 0 })
  })

  it('marks a number, month or weekday it never says, and removes nothing', () => {
    const md = '## Pricing\n- Pro plan is $39\n  - a detail\n- Ship in April\n- Review on Monday'
    expect(verifyNotes(md, source, true).md).toBe(['## Pricing', mark('- Pro plan is $39'), '  - a detail', mark('- Ship in April'), mark('- Review on Monday')].join('\n'))
  })

  it.each([
    ['half a million', '$500,000'], ['two and a half million', '2.5 million'], ['a million and a half', '$1.5 million'], ['forty to fifty thousand', '$40k-$50k'],
    ['between 40 and 50 thousand', '$40,000 to $50,000'], ['Revenue was 4.2M', '4.2 million'], ['it costs 1,000,000', '$1M'], ['two lakh', '200000'], ['two point five million dollars', '$2.5M'], ['three and a half hours', '3.5 hours'], ['meet at 3', '3:00 pm'],
  ])('reads "%s" as said by "%s"', (said, noted) => {
    expect(verifyNotes(`- ${noted}`, { text: said, people: [] }, true).marked).toBe(0)
  })

  it('marks an invented magnitude, and takes 15m as minutes', () => {
    expect(verifyNotes('- $5M raised', { text: '5 people', people: [] }, true).marked).toBe(1)
    expect(verifyNotes('- 15m break', { text: 'fifteen minutes', people: [] }, true).marked).toBe(0)
  })

  it('takes the name off a next step given to someone never named, and leaves other bold labels', () => {
    const r = verifyNotes('## A\n- **Pricing:** raise it\n## Next steps\n- **Marcus:** post the roles\n- **You:** check', source, true)
    expect(r.md).toBe('## A\n- **Pricing:** raise it\n## Next steps\n- post the roles\n- **You:** check')
    expect(r.unnamed).toBe(1)
  })

  it('finds a name in a script without spaces', () => {
    expect(verifyNotes('## Next steps\n- **田中:** x', { text: '田中さんがやります', people: [] }, false).unnamed).toBe(0)
  })

  it('leaves figures alone where number words can\'t be read', () => {
    expect(verifyNotes('- 39 Euro', source, false).md).toBe('- 39 Euro')
  })
})

describe('keepsEverything', () => {
  const before = '## A\n- Price is 29\n## B\n- Price again\n- Decided: ship\n## Next steps\n- **Sam:** post 2 roles'
  it('accepts a rearrangement and refuses a lost or new figure, owner or decision', () => {
    expect(keepsEverything(before, '## A\n- Price is 29\n- Decided: ship\n## Next steps\n- **Sam:** post 2 roles')).toBe(true)
    expect(keepsEverything(before, before.replace('29', '30'))).toBe(false)
    expect(keepsEverything(before, before.replace('**Sam:**', '**Al:**'))).toBe(false)
    expect(keepsEverything(before, before.replace('Decided: ', ''))).toBe(false)
    expect(keepsEverything(before, 'Sure!')).toBe(false)
    const two = `${before}\n- send the deck`
    expect(keepsEverything(two, before)).toBe(false)
  })
})

// a long meeting for a 4k context: each line about 40 tokens
const segments = (lines: number) => Array.from({ length: lines }, (_, i) => ({ id: i, meetingId: 'm', track: 'them' as const, startMs: i * 5000, endMs: i * 5000 + 4000, speaker: i % 2 ? 'Sam' : 'Priya',
  text: `We talked at some length about the plan and the price of 29 dollars for line ${i}, and what comes after it for the team.` }))
const input = (lines: number): EnhanceInput => ({ meeting: { title: 'Sync', attendees: [] }, mine: '', segments: segments(lines) as EnhanceInput['segments'], language: 'en' })
const shaped = (title: string, point = 'Price is 29 dollars') => JSON.stringify({ topics: [{ title, points: [point], decisions: [] }], nextSteps: [] })
const small = (chat: Llm['chat'], more: Partial<Llm> = {}): Llm => ({ contextSize: 4096, count: async (xs) => xs.map((x) => Math.ceil(x.length / 4)), chat, ...more })

describe('a small model\'s notes', () => {
  it('a short meeting is asked for once, in the fixed shape, and checked', async () => {
    const asked: unknown[] = []
    const llm = small(async (_p, _t, o) => { asked.push(o?.structured); return JSON.stringify({ topics: [{ title: 'Pricing', points: ['Price is 29 dollars', 'Price is 99 dollars'], decisions: [] }], nextSteps: [] }) })
    expect(await enhance(input(3), llm, () => {})).toBe(`## Pricing\n- Price is 29 dollars\n- Price is 99 dollars ${UNHEARD}`)
    expect(asked).toEqual(['notes'])
  })

  it('a part it can\'t write leaves the others, and says so', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    let n = 0
    const llm = small(async () => { if (++n === 2) throw notesAiFailed.answer('Apple Intelligence', 'guardrail', true, true); return shaped(`Topic ${n}`) })
    const md = await enhance(input(200), llm, () => {})
    expect(md).toContain('## Topic 1')
    expect(md).toContain('## Topic 3')
    expect(md).toContain('couldn’t summarize part of this meeting')
  })

  it('fails when it can\'t write any part', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const llm = small(async () => { throw notesAiFailed.answer('Apple Intelligence', 'not ready', true, true) })
    await expect(enhance(input(200), llm, () => {})).rejects.toThrow('not ready')
  })

  it('gone part way fails, rather than saving the start of the meeting as its notes', async () => {
    let n = 0
    const llm = small(async () => { if (++n > 1) throw notesAiFailed.slow('Apple Intelligence'); return shaped('A') })
    await expect(enhance(input(200), llm, () => {})).rejects.toThrow()
    expect(n).toBe(2)
  })

  it('never saves an answer cut off part way as the notes', async () => {
    await expect(enhance(input(3), small(async () => '{"topics": [{"title": "Pri'), () => {})).rejects.toThrow('no notes came back')
  })

  it('an empty shape is asked again as free text', async () => {
    const llm = small(async (_p, _t, o) => (o?.structured ? '{"topics":[],"nextSteps":[]}' : '## Hello\n- Sound check'))
    expect(await enhance(input(3), llm, () => {})).toContain('Sound check')
  })

  it('checks a free-text answer too, and keeps the mark outside the person\'s words', async () => {
    const llm = small(async () => '## Budget\n- The budget is 90000 dollars\n## Next steps\n- **Zed:** send it')
    const md = await enhance(input(3), llm, () => {})
    expect(md).toContain(`90000 dollars ${UNHEARD}`)
    expect(md).not.toContain('Zed')
    expect(markMine(`- Ship the pricing page Friday ${UNHEARD}`, '- ship the pricing page Friday')).toBe(`- <mine>Ship the pricing page Friday</mine> ${UNHEARD}`)
  })

  it('Markdown from a model standing in still gets its next steps asked for', async () => {
    let n = 0
    const llm = small(async () => (++n === 1 ? '## Contract\n- Contract discussed' : '## Next steps\n- **Sam:** send it'))
    expect(await enhance(input(3), llm, () => {})).toContain('**Sam:** send it')
  })

  const local = (answer: (prompt: string) => string): Llm => ({ contextSize: 16_384, count: async (xs) => xs.map((x) => Math.ceil(x.length / 4)), chat: async (p) => answer(p) })
  const parts = () => { let n = 0; return async () => shaped(`Topic ${String.fromCharCode(65 + n++)}`, `Point ${String.fromCharCode(64 + n)} at 29 dollars`) }

  it('the local model tidies the joined parts', async () => {
    const llm = small(parts(), { finisher: async () => local((p) => p.split('<notes>\n')[1].split('\n</notes>')[0].replace('## Topic A', '## Pricing')) })
    expect(await enhance(input(200), llm, () => {})).toContain('## Pricing')
  })

  it('the joined parts stand when the local model fails or loses something', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    for (const finisher of [async () => { throw new Error('no memory') }, async () => local(() => '## Short\n- nothing')]) {
      expect(await enhance(input(200), small(parts(), { finisher }), () => {})).toContain('## Topic B')
    }
  })
})

describe.skipIf(process.platform === 'win32')('Apple Intelligence through the helper', () => {
  const dirs: string[] = []
  afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })))
  /** body runs with `input` (the request) and `n` (which run this is) */
  function fake(body: string) {
    const dir = mkdtempSync(join(tmpdir(), 'yogurt-apple-'))
    dirs.push(dir)
    const file = join(dir, 'yogurt-audio'), runs = join(dir, 'runs')
    writeFileSync(file, `#!/usr/bin/env node
const fs = require('node:fs')
let input = ''
process.stdin.on('data', (c) => { input += c })
process.stdin.on('end', () => { fs.appendFileSync(${JSON.stringify(runs)}, input + '\\n'); const n = fs.readFileSync(${JSON.stringify(runs)}, 'utf8').trim().split('\\n').length; const say = (o) => process.stdout.write(JSON.stringify(o) + '\\n'); ${body} })
`)
    chmodSync(file, 0o755)
    return { file, requests: () => readFileSync(runs, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) }
  }

  it('asks once more after an error before any words', async () => {
    const f = fake(`if (n === 1) say({ t: 'error', message: 'not ready' }); else { say({ t: 'token', text: 'ok' }); say({ t: 'done' }) }`)
    expect(await appleLlm({ binary: f.file, retryMs: 0 }).chat('x', () => {})).toBe('ok')
    expect(f.requests()).toHaveLength(2)
  })

  it('does not ask again once words were written', async () => {
    const f = fake(`say({ t: 'token', text: 'Half' }); say({ t: 'error', message: 'stopped' })`)
    await expect(appleLlm({ binary: f.file, retryMs: 0 }).chat('x', () => {})).rejects.toThrow('stopped')
    expect(f.requests()).toHaveLength(1)
  })

  it('asks for the fixed shape and does not show it as words', async () => {
    const f = fake(`say({ t: 'token', text: '{"topics":[]}' }); say({ t: 'done' })`)
    const seen: string[] = []
    expect(await appleLlm({ binary: f.file }).chat('x', (t) => seen.push(t), { structured: 'notes' })).toBe('{"topics":[]}')
    expect(seen).toEqual([])
    expect(f.requests()[0].structured).toBe('notes')
  })
})

describe('the router', () => {
  const llm: Llm = { contextSize: 4096, count: async (xs) => xs.map((x) => x.length), chat: async () => 'x' }
  const router = (kind: 'apple' | 'ollama', localReady: boolean) => createNotesRouter({
    local: { llm: async () => llm, needsLoad: () => false, unload: async () => {}, loaded: () => 'model.gguf' },
    localReady: () => localReady, saved: () => ({ kind }), provider: () => llm,
  })
  it('gives Apple Intelligence the local model to tidy with, only when it is downloaded', async () => {
    expect((await router('apple', true).llm()).finisher).toBeTypeOf('function')
    expect((await router('apple', false).llm()).finisher).toBeUndefined()
    expect((await router('ollama', true).llm()).finisher).toBeUndefined()
  })
  it('tidying does not count as falling back', async () => {
    const r = await router('apple', true).llm()
    await r.finisher!()
    expect(r.fallback!()).toBeUndefined()
  })
})
