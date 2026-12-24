import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { APPLE_CONTEXT, appleAvailable, appleLlm } from '../src/main/notesAi/apple'
import { NotesAiError } from '../src/main/notesAi/error'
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
    const answer = await appleLlm({ binary: file }).chat('Summarize', (t) => seen.push(t), { maxTokens: 50, before: ['a', 'b'] })
    expect(answer).toBe('We ship Tuesday.')
    expect(seen).toEqual(['We ship ', 'Tuesday.'])
  })

  it('says why in plain words when it cannot answer', async () => {
    const file = fake(line({ t: 'error', message: 'guardrail violation' }))
    const e = await appleLlm({ binary: file }).chat('x', () => {}).catch((x) => x)
    expect(e).toBeInstanceOf(NotesAiError)
    expect((e as Error).message).toContain('guardrail violation')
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
