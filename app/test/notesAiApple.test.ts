import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { APPLE_CONTEXT, appleAvailable, appleLlm } from '../src/main/notesAi/apple'
import { NotesAiError } from '../src/main/notesAi/error'
import { createNotesRouter } from '../src/main/notesAi/router'
import type { Llm } from '../src/main/notes/enhance'
import { notesTokens, summaryTokens } from '../src/main/notes/enhance'
import { answerTokens, historyTurns } from '../src/main/chat'

// A stand-in for `yogurt-audio apple-intelligence`: never the real model.
const dirs: string[] = []
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })))
function fake(body: string) {
  const dir = mkdtempSync(join(tmpdir(), 'yogurt-apple-'))
  dirs.push(dir)
  const file = join(dir, 'yogurt-audio')
  writeFileSync(file, `#!/usr/bin/env node
let input = ''
process.stdin.on('data', (c) => { input += c })
process.stdin.on('end', () => { ${body} })
if (process.argv[3] === 'check') { process.stdout.write(JSON.stringify({ available: process.env.APPLE_OFF ? false : true }) + '\\n'); process.exit(0) }
`)
  chmodSync(file, 0o755)
  return file
}
const line = (o: object) => `process.stdout.write(${JSON.stringify(JSON.stringify(o) + '\n')});`

describe.skipIf(process.platform === 'win32')('Apple Intelligence for notes', () => {
  it('streams the answer as it is written and sends the request on stdin', async () => {
    const file = fake([line({ t: 'token', text: 'We ship ' }), line({ t: 'token', text: 'Tuesday.' }), line({ t: 'done' }),
      `process.stderr.write(input)`].join('\n'))
    const seen: string[] = []
    const answer = await appleLlm({ binary: file, retryMs: 0 }).chat('Summarize', (t) => seen.push(t), { maxTokens: 50, before: ['a', 'b'] })
    expect(answer).toBe('We ship Tuesday.')
    expect(seen).toEqual(['We ship ', 'Tuesday.'])
  })

  it('says why in plain words when it cannot answer', async () => {
    const file = fake(line({ t: 'error', message: 'guardrail violation' }))
    const e = await appleLlm({ binary: file, retryMs: 0 }).chat('x', () => {}).catch((x) => x)
    expect(e).toBeInstanceOf(NotesAiError)
    expect((e as Error).message).toContain('guardrail violation')
  })

  it('counts what the model says it cannot do as unreachable, so a backup can write the note', async () => {
    const refused = await appleLlm({ binary: fake(line({ t: 'error', message: 'guardrail violation' })), retryMs: 0 }).chat('x', () => {}).catch((x) => x)
    expect((refused as NotesAiError).unreachable).toBe(true)
    // the helper quitting with no word of why
    const crashed = await appleLlm({ binary: fake('process.exit(3)'), retryMs: 0 }).chat('x', () => {}).catch((x) => x)
    expect(crashed).toBeInstanceOf(NotesAiError)
    expect((crashed as NotesAiError).unreachable).toBe(true)
  })

  it('is gone when the helper is missing', async () => {
    const e = await appleLlm({ binary: join(tmpdir(), 'no-such-yogurt-audio') }).chat('x', () => {}).catch((x) => x)
    expect(e).toBeInstanceOf(NotesAiError)
    expect((e as NotesAiError).unreachable).toBe(true)
  })

  it('reports availability from the helper, and none without one', async () => {
    expect(await appleAvailable(undefined)).toBe(false)
    if (process.platform === 'darwin') expect(await appleAvailable(fake(''))).toBe(true)
  })
})

describe('a small context', () => {
  it('shrinks the notes and part summaries; larger contexts keep their sizes', () => {
    expect(notesTokens({ contextSize: APPLE_CONTEXT })).toBe(1024)
    expect(summaryTokens({ contextSize: APPLE_CONTEXT })).toBe(682)
    expect(notesTokens({ contextSize: 16_384 })).toBe(2048)
    expect(summaryTokens({ contextSize: 16_384 })).toBe(700)
  })
})

describe('chat in a small context', () => {
  it('answers shorter and carries fewer earlier questions; larger contexts keep their sizes', () => {
    expect(answerTokens({ contextSize: APPLE_CONTEXT })).toBe(682)
    expect(historyTurns({ contextSize: APPLE_CONTEXT })).toBe(2)
    expect(answerTokens({ contextSize: 16_384 })).toBe(1024)
    expect(historyTurns({ contextSize: 16_384 })).toBe(6)
  })
})

describe.skipIf(process.platform === 'win32')('Apple Intelligence failing, with the local model kept as a backup', () => {
  const local: Llm = { contextSize: 8192, count: async (xs) => xs.map((x) => x.length), chat: async (_p, onToken) => { onToken('local notes'); return 'local notes' } }
  const router = (binary: string, localReady = true) => createNotesRouter({
    local: { llm: async () => local, needsLoad: () => false, unload: async () => {}, loaded: () => 'model.gguf' },
    localReady: () => localReady, saved: () => ({ kind: 'apple' }), backupContext: 8192,
    provider: () => ({ contextSize: APPLE_CONTEXT, count: async (xs) => xs.map((x) => x.length), ...appleLlm({ binary, retryMs: 0 }) }),
  })

  it('the local model writes the notes when Apple Intelligence refuses, and says so', async () => {
    const r = router(fake(line({ t: 'error', message: 'guardrail violation' })))
    const llm = await r.llm()
    expect(await llm.chat('Summarize', () => {})).toBe('local notes')
    expect(llm.fallback?.()).toContain('Apple Intelligence')
  })

  it('the local model writes them when the helper fails outright', async () => {
    const llm = await router(fake('process.exit(3)')).llm()
    expect(await llm.chat('Summarize', () => {})).toBe('local notes')
  })

  it('without a local model the note fails with what Apple said', async () => {
    const llm = await router(fake(line({ t: 'error', message: 'guardrail violation' })), false).llm()
    const e = await llm.chat('Summarize', () => {}).catch((x) => x)
    expect((e as Error).message).toContain('guardrail violation')
  })

  it('after some words were written they are never swapped for the local model\'s', async () => {
    const llm = await router(fake([line({ t: 'token', text: 'Half a ' }), line({ t: 'error', message: 'stopped' })].join('\n'))).llm()
    const seen: string[] = []
    const e = await llm.chat('Summarize', (t) => seen.push(t)).catch((x) => x)
    expect(seen).toEqual(['Half a '])
    expect((e as Error).message).toContain('stopped')
  })

  it('an answer that works is Apple Intelligence\'s, with no fallback line', async () => {
    const llm = await router(fake([line({ t: 'token', text: 'Apple notes' }), line({ t: 'done' })].join('\n'))).llm()
    expect(await llm.chat('Summarize', () => {})).toBe('Apple notes')
    expect(llm.fallback?.()).toBeUndefined()
  })
})
