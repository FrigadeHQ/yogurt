import { execFile, spawn } from 'node:child_process'
import type { Llm } from '../notes/enhance'
import { NotesAiError, notesAiFailed } from './error'
import { notesAiTool } from '../../shared/notesAi'

/**
 * Apple Intelligence writes the notes: the on-device model of macOS 26, reached through the recorder's helper
 * (yogurt-audio apple-intelligence). One process an answer, the request on stdin and the answer streamed back as JSON
 * lines. Nothing leaves this Mac. It reads about 4,000 tokens at once (prompt and answer together), so the notes
 * take the long-meeting path (a summary of each part) far sooner than with the other models.
 */

/** what it reads at once, prompt and answer together */
export const APPLE_CONTEXT = 4096
const TIMEOUT_MS = 10 * 60_000
/** its errors often pass in a moment (the safety check not ready): asked once more before giving up */
const RETRY_MS = 2000
const NAME = notesAiTool({ kind: 'apple' })

/** can this Mac run it (macOS 26 on Apple Silicon, Apple Intelligence on and its model downloaded)? */
export function appleAvailable(binary: string | undefined): Promise<boolean> {
  if (!binary || process.platform !== 'darwin') return Promise.resolve(false)
  return new Promise((resolve) => {
    execFile(binary, ['apple-intelligence', 'check'], { timeout: 10_000 }, (err, out) => {
      if (err) { resolve(false); return }
      try { resolve(JSON.parse(out).available === true) } catch { resolve(false) }
    })
  })
}

export function appleLlm(o: { binary: string; signal?: AbortSignal; timeoutMs?: number; retryMs?: number }): Pick<Llm, 'chat'> {
  const ask: Llm['chat'] = (prompt, onToken, opts) => new Promise<string>((resolve, reject) => {
      const child = spawn(o.binary, ['apple-intelligence', 'chat'], { stdio: ['pipe', 'pipe', 'pipe'] })
      let text = '', out = '', err = '', done = false, failure: string | undefined
      const finish = (e?: Error) => {
        if (done) return
        done = true
        clearTimeout(timer)
        o.signal?.removeEventListener('abort', stop)
        if (child.exitCode === null) child.kill()
        if (e) reject(e); else resolve(text)
      }
      // stopped by the job: what was written stands, as with this computer's model
      const stop = () => finish()
      o.signal?.addEventListener('abort', stop, { once: true })
      const timer = setTimeout(() => finish(notesAiFailed.slow(NAME)), o.timeoutMs ?? TIMEOUT_MS)
      const read = (line: string) => {
        let e
        try { e = JSON.parse(line) } catch { return }
        if (e.t === 'token' && typeof e.text === 'string' && !done) { text += e.text; if (!opts?.structured) onToken(e.text) }
        else if (e.t === 'error') failure = String(e.message ?? '')
      }
      child.stdout.on('data', (chunk: Buffer) => {
        out += chunk.toString()
        const lines = out.split('\n')
        out = lines.pop() ?? ''
        lines.forEach(read)
      })
      child.stderr.on('data', (chunk: Buffer) => { err = (err + chunk.toString()).slice(-2000) })
      child.on('error', (e: NodeJS.ErrnoException) => finish(e.code === 'ENOENT' ? notesAiFailed.gone(NAME) : notesAiFailed.answer(NAME, e.message, true)))
      child.on('close', (code) => {
        if (done) return
        if (out.trim()) read(out)
        if (failure !== undefined) { finish(notesAiFailed.answer(NAME, failure || 'it could not answer', true, true)); return }
        if (code !== 0) { finish(notesAiFailed.answer(NAME, err.trim().split('\n').filter(Boolean).at(-1) || `exit ${code}`, true, true)); return }
        finish()
      })
      child.stdin.on('error', () => { /* it quit before reading: its exit says why */ })
      child.stdin.end(JSON.stringify({ prompt, before: opts?.before ?? [], ...(opts?.maxTokens ? { maxTokens: opts.maxTokens } : {}), ...(opts?.temperature !== undefined ? { temperature: opts.temperature } : {}), ...(opts?.structured ? { structured: opts.structured } : {}) }))
  })
  return {
    async chat(prompt, onToken, opts) {
      let wrote = false
      const write = (text: string) => { wrote = true; onToken(text) }
      try {
        return await ask(prompt, write, opts)
      } catch (e) {
        // only a failure it reported itself, before any words: a missing helper or a timeout would only repeat
        if (wrote || o.signal?.aborted || !(e instanceof NotesAiError) || !e.retry) throw e
        await new Promise((r) => setTimeout(r, o.retryMs ?? RETRY_MS))
        if (o.signal?.aborted) throw e
        return ask(prompt, write, opts)
      }
    },
  }
}
