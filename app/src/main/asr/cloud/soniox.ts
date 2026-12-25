import { unspaced } from '../../../shared/said'
import { ask, heard, lost, wavBlob, type Refusal } from './http'
import { CloudError, type CloudAdapter, type CloudRequest, type CloudWord } from './types'

const API = 'https://api.soniox.com/v1'
type Token = { text: string; start_ms?: number; end_ms?: number; language?: string; is_audio_event?: boolean; translation_status?: string }

/** docs: stt/concepts/supported-languages */
export const SONIOX_LANGUAGES = new Set('af sq ar az eu be bn bs bg ca zh hr cs da nl en et fi fr gl de el gu he hi hu is id it ja kn kk ko lv lt mk ms ml mr no fa pl pt pa ro ru sr sk sl es su sw sv tl ta te th tr uk ur uz vi cy'.split(' '))

const refusal: Refusal = (status, body) => {
  if (/balance_exhausted|budget_exhausted/.test(String(body?.error_type))) return 'credit'
  return status === 400 && body?.error_type !== 'invalid_audio_file' ? 'unavailable' : undefined
}

const pause = (ms: number, signal: AbortSignal): Promise<void> => new Promise((resolve, reject) => {
  if (signal.aborted) return reject(lost('Soniox', signal, signal.reason))
  const stop = () => { clearTimeout(timer); reject(lost('Soniox', signal, signal.reason)) }
  const timer = setTimeout(() => { signal.removeEventListener('abort', stop); resolve() }, ms)
  signal.addEventListener('abort', stop, { once: true })
})

/** waits between tries at a delete: a transcription still being worked on refuses to go, for minutes on a busy day */
const BACKOFF_MS = [2000, 5000, 15_000, 30_000, 60_000, 120_000]

/** true once it is gone */
async function remove(r: CloudRequest, path: string): Promise<boolean> {
  for (let tries = 0; ; tries++) {
    let status: number | undefined
    try {
      await ask('Soniox', { key: r.key, fetchFn: r.fetchFn, signal: AbortSignal.timeout(15_000) }, API + path, { method: 'DELETE', headers: { Authorization: `Bearer ${r.key}` } },
        (s) => { status = s; return undefined })
      return true
    } catch {
      if (status === 404) return true
      // no status: the network. Anything else refused would be refused again.
      const later = status === undefined || status === 409 || status === 429 || status >= 500
      if (!later || tries >= BACKOFF_MS.length) return false
      await new Promise((done) => setTimeout(done, BACKOFF_MS[tries]))
    }
  }
}

const cleaning = new Set<Promise<void>>()

/** resolves once no delete is pending; quitting waits a moment for it */
export async function sonioxCleanups(): Promise<void> {
  while (cleaning.size) await Promise.all(cleaning)
}

/**
 * What was uploaded or started is deleted on its own time: the account holds only so many, and the reading must not wait.
 * The last made goes first, and the file stays while the transcription that refers to it does.
 */
function cleanUp(r: CloudRequest, made: Array<Promise<string | undefined>>): void {
  const task: Promise<void> = (async () => {
    for (const path of (await Promise.all(made)).reverse()) if (path && !(await remove(r, path))) return
  })().finally(() => cleaning.delete(task))
  cleaning.add(task)
}

/**
 * Makes something on their side. A caller who gives up does not cut the request off: the thing may already be there,
 * and only its answer says which one to delete.
 */
async function make(r: CloudRequest, path: '/files' | '/transcriptions', init: RequestInit, made: Array<Promise<string | undefined>>): Promise<string> {
  if (r.signal.aborted) throw lost('Soniox', r.signal, r.signal.reason)
  const id: Promise<string> = ask('Soniox', { key: r.key, fetchFn: r.fetchFn, signal: AbortSignal.timeout(30_000) }, API + path, init, refusal).then((b) => String(b.id))
  made.push(id.then((x) => `${path}/${x}`, () => undefined))
  let stop = () => {}
  try {
    return await Promise.race([id, new Promise<never>((_, reject) => {
      stop = () => reject(lost('Soniox', r.signal, r.signal.reason))
      r.signal.addEventListener('abort', stop, { once: true })
    })])
  } finally { r.signal.removeEventListener('abort', stop) }
}

/** tokens are pieces of words; a space, inside one or alone, starts the next. Writing without spaces stays a word a token. */
function wordsOf(tokens: Token[]): CloudWord[] | undefined {
  const words: CloudWord[] = []
  let open = false
  for (const t of tokens) {
    const text = t.text.trim()
    if (!text) { open = false; continue }
    if (typeof t.start_ms !== 'number' || typeof t.end_ms !== 'number') return
    const last = words.at(-1)
    const joins = open && last && !/^\s/.test(t.text) && (/^\p{P}+$/u.test(text) || (!unspaced([...text][0]) && !unspaced([...last.text].at(-1))))
    if (joins) { last.text += text; last.endMs = t.end_ms } else words.push({ text, startMs: t.start_ms, endMs: t.end_ms })
    open = !/\s$/.test(t.text)
  }
  return words.length ? words : undefined
}

/** the language of most of the letters */
function languageOf(tokens: Token[]): string | undefined {
  const letters = new Map<string, number>()
  for (const t of tokens) if (t.language) letters.set(t.language, (letters.get(t.language) ?? 0) + t.text.trim().length)
  return heard([...letters].sort((a, b) => b[1] - a[1])[0]?.[0])
}

/** no one-request form: upload, start, wait, fetch */
export const soniox: CloudAdapter = async (r) => {
  const headers = { Authorization: `Bearer ${r.key}` }
  const get = (path: string) => ask('Soniox', r, API + path, { headers }, refusal)
  const made: Array<Promise<string | undefined>> = []
  try {
    const form = new FormData()
    form.append('file', wavBlob(r.wav), 'audio.wav')
    const file = await make(r, '/files', { method: 'POST', headers, body: form }, made)
    const job = await make(r, '/transcriptions', { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'stt-async-v6', file_id: file, ...(r.languages.length && { language_hints: r.languages }), enable_language_identification: true }) }, made)
    // the caller's deadline usually ends the wait first
    for (let polls = 0; ; polls++) {
      await pause(Math.min(200 + polls * 100, 1000), r.signal)
      const state = await get(`/transcriptions/${job}`)
      if (state.status === 'completed') break
      // the docs name a failed job both ways
      if (state.status === 'error' || state.status === 'failed') {
        const why = `${state.error_type} ${state.error_message}`
        throw new CloudError(/balance|budget/i.test(why) ? 'credit' : /audio|decod|duration/i.test(why) ? 'audio' : 'unavailable', 'Soniox could not transcribe the audio')
      }
      if (polls >= 60) throw new CloudError('unavailable', 'Soniox took too long')
    }
    const body = await get(`/transcriptions/${job}/transcript`)
    const tokens: Token[] = (body.tokens ?? []).filter((t: Token) => !t.is_audio_event && t.translation_status !== 'translation')
    const words = wordsOf(tokens), language = languageOf(tokens)
    return { text: String(body.text ?? '').trim(), ...(words && { words }), ...(language && { language }) }
  } finally {
    cleanUp(r, made)
  }
}
