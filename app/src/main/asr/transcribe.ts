import type { Segment } from '../store'
import type { Track } from '../capture'
import type { Chunk } from './chunker'
import { languageName } from './appleSpeech'
import { tokens } from './echo'
import { joinSaid, unspaced } from '../../shared/said'
import { isPromptEcho, isSilenceGuess, isSubtitleCredit, withoutPromptLabel } from './hallucination'
import { isPhantom, lineLevel } from './phantom'
import { garbageSignal, garbageWatch, GARBAGE_MIN_CLEAR_MS, judgeable, parakeetCovers, parakeetPasses, parakeetSegments, shortAndUnsure, type HeardSegment, type ParakeetToken } from './parakeet'
import { codeOf, cohereFirst, engineFor, type Engine } from './routes'
import { tinyasrCode, tinyasrSegments, type TinyasrWord } from './tinyasr'

/** What a chunk turns into: lines on meeting time. The meeting and the speaker are added where they are saved. */
export type Line = Omit<Segment, 'id' | 'meetingId' | 'speaker'> & {
  /** whisper's words with their times (live view only, never saved) */
  words?: Array<{ text: string; startMs: number; endMs: number }>
}
/** partial: a quick greedy reading of a chunk still being spoken (shown, never saved); the default is the careful beam search */
export type Transcribe = (c: Chunk, o?: { partial?: boolean }) => Promise<Line[]>

/** 16 kHz mono 16-bit wav, built in memory */
export function wavBytes(samples: Float32Array): Buffer {
  const n = samples.length * 2
  const b = Buffer.alloc(44 + n)
  b.write('RIFF', 0, 'ascii'); b.writeUInt32LE(36 + n, 4); b.write('WAVE', 8, 'ascii')
  b.write('fmt ', 12, 'ascii'); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22)
  b.writeUInt32LE(16000, 24); b.writeUInt32LE(32000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34)
  b.write('data', 36, 'ascii'); b.writeUInt32LE(n, 40)
  for (let i = 0; i < samples.length; i++) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i])) * (samples[i] < 0 ? 32768 : 32767)), 44 + i * 2)
  return b
}

/** Empty, or the same few words over and over: whisper lost its way, usually because the language was wrong */
export function isGarbled(text: string): boolean {
  if (!text.trim()) return true
  const ts = tokens(text)
  return ts.length >= 8 && new Set(ts).size / ts.length <= 0.25
}

/** Noise tags and silence guesses whisper writes when nothing was said */
const NOISE = /^[[(♪*].*[\])♪*]$|^[♪\s.]+$/

type Heard = { start: number; end: number; text: string; avg_logprob?: number; no_speech_prob?: number; words?: Array<{ word: string; start: number; end: number }> }
type Verbose = { detected_language?: string; language?: string; detected_language_probability?: number; segments?: Heard[] }

/** how a segment starts when it carries on the one before: a letter or digit, or what closes a word or a clause */
const WORD_ON = /^[\p{L}\p{N}\p{M}]/u, WORD_END = /[\p{L}\p{N}\p{M}'’-]$/u
const CLOSES = /^[,.!?;:%'’\-…、。，．！？：；％]/u

/**
 * whisper ends a segment where a timestamp falls, which can be inside a word (" die In" + "sel verlassen") or before
 * a comma. Only a leading space starts a new word, so a segment without one belongs to the line before it.
 * Japanese and Chinese have no spaces at all: there a segment is its own line, unless it starts with a comma or a full stop.
 */
export function wholeSegments(segments: Heard[]): Heard[] {
  const out: Heard[] = []
  for (const s of segments) {
    const prev = out[out.length - 1]
    const on = prev && !/\s$/.test(prev.text) && prev.text.trim() && (CLOSES.test(s.text)
      || (WORD_ON.test(s.text) && WORD_END.test(prev.text) && !unspaced([...s.text][0]) && !unspaced([...prev.text].at(-1))))
    if (!prev || !on) { out.push({ ...s }); continue }
    prev.text += s.text
    prev.end = s.end
    if (prev.words || s.words) prev.words = [...(prev.words ?? []), ...(s.words ?? [])]
    // dropped as silence only when both parts would be
    if (prev.avg_logprob !== undefined && s.avg_logprob !== undefined) prev.avg_logprob = Math.max(prev.avg_logprob, s.avg_logprob)
    if (prev.no_speech_prob !== undefined && s.no_speech_prob !== undefined) prev.no_speech_prob = Math.min(prev.no_speech_prob, s.no_speech_prob)
  }
  return out
}

/** One speech server: where it is, and what to do when a request to it fails or finishes */
export type Target = {
  /** where the server is; starts it if need be */
  url: () => Promise<string>
  /** a request failed: bring the server back (true) or give up (false). Asked on each failed call; the server decides how often it agrees. */
  recover?: (reason: 'gone' | 'timeout', used?: string) => Promise<boolean>
  /** how long one request may take before the server is taken to be hung (default: requestTimeoutMs), or how long for this many samples */
  timeoutMs?: number | ((samples: number) => number)
  /** a careful (not partial) request to the server at `used` finished, after ms: how fast it reads */
  onTimed?: (samples: number, ms: number, used?: string) => void
}

type Opts = Target & {
  signal?: AbortSignal
  fetchFn?: typeof fetch
  /** the language a chunk was heard in, and how much was said in it (the notes are written in the main one) */
  /** locked: the track already had a language lock when this chunk was heard (one odd chunk before the lock should change nothing) */
  onLanguage?: (track: Track, language: string, chars: number, locked: boolean) => void
  /** the meeting's names and companies (vocab.ts whisperPrompt), read for each chunk since people join during a call */
  prompt?: () => string
  /** the language to tell whisper on every chunk (English only), read each time so a change counts from the next one; none: detect */
  language?: () => string | undefined
  /**
   * Parakeet's server, for tracks in a language it covers (asr/parakeet.ts): English only goes straight to it; in
   * Multi-language whisper hears which language a track is in first. None: whisper reads everything, as before.
   */
  parakeet?: Target & {
    /**
     * a small whisper that hears which language a track is in while the main one (url, above) is a bigger model kept
     * for the languages Parakeet doesn't cover; none: the main whisper hears the language too
     */
    lid?: Target
    /** a track got its reader, or changed it: which, and why (for the log; whisper that can't keep up live pauses here) */
    onEngine?: (track: Track, engine: Engine, why: string) => void
    /**
     * a language Parakeet doesn't cover was clearly heard (whisper's name for it), told once per language as soon as
     * it is: on the first such chunk, or when a track falls off Parakeet over it. A bigger whisper may be fetched.
     */
    onUncovered?: (language: string) => void
    /**
     * parakeet-server failed twice in a row on a track (it won't start, crashed, or answers with an error), so whisper
     * has the track for the rest of the meeting. never: it did not answer once in this meeting.
     */
    onFailed?: (f: { track: Track; error: unknown; never: boolean }) => void
    /** whisper has both tracks from now on: Parakeet can't keep up here and whisper can (asr/index.ts) */
    handedOff?: () => boolean
  }
  /**
   * Cohere's server, for tracks in a language it reads first (asr/routes.ts), always told that language. None: it is
   * not downloaded yet (or failed in an earlier meeting), and the readers before it read those languages.
   */
  cohere?: Target & {
    /** cohere-server failed twice in a row on a track: the next reader in the table has the track for the rest of the meeting. never: it did not answer once in this meeting */
    onFailed?: (f: { track: Track; error: unknown; never: boolean }) => void
  }
  /**
   * TinyASR's server (Settings → Beta → Lightweight transcription): it reads every language it has a model for, always
   * told that language, before anyone else. None: lightweight transcription is off.
   */
  tinyasr?: Target & {
    /** the file of the model that reads this language (a code), once it is downloaded: asked on each chunk, so a model that lands during a meeting reads the rest of it */
    modelFor: (code: string) => string | undefined
    /** a track is in this language (a code) and its model is not there: it may be fetched (told once per language) */
    onWanted?: (code: string) => void
    /** a track got its reader, or changed it: for the log */
    onEngine?: (track: Track, engine: Engine, why: string) => void
    /** tinyasr-server failed twice in a row on a track: whisper has the track for the rest of the meeting. never: it did not answer once in this meeting */
    onFailed?: (f: { track: Track; error: unknown; never: boolean }) => void
  }
  /** a track is in a language Cohere reads first while Cohere is not there: it may be fetched (told once) */
  wantCohere?: () => void
}

/** a chunk takes well under its own length to transcribe: 4 times that (at least 30 s) means the server hung */
export const requestTimeoutMs = (samples: number): number => Math.max(30_000, Math.round((samples / 16) * 4))

const MIN_LOCK_PROB = 0.8
const MIN_CLEAR_MS = 300
const MIN_LOCK_TOKENS = 2
/** how sure whisper must be that a locked track is now in another language, and how many lines in a row, to follow it */
const SWITCH_PROB = 0.9
const SWITCH_LINES = 2
/** failures of parakeet-server in a row on a track before whisper takes the track for the rest of the meeting */
export const PARAKEET_FAILURES = 2
/**
 * With Parakeet, the lock decides who reads the rest of the track, and the small whisper that hears the language is
 * only reliable on about 10 s of speech (every clip right at 10 s, 95.5% at 5 s): a track is locked once that much of
 * it was clearly heard in one language.
 */
export const PARAKEET_LOCK_MS = 10_000

/**
 * One request to a speech server's /inference, the server brought back and the request tried again when it crashed or
 * hung: twice at most (a graphics card that hangs twice moves to the processor on the second, #76, and the chunk still gets read).
 */
async function post(t: Target, samples: Float32Array, fields: Record<string, string>, o: { signal?: AbortSignal; fetchFn?: typeof fetch; timed?: boolean; name?: string }): Promise<unknown> {
  const fetchFn = o.fetchFn ?? fetch
  let used: string | undefined
  const send = async () => {
    // stopped already: nothing is sent
    o.signal?.throwIfAborted()
    const form = new FormData()
    form.set('file', new Blob([new Uint8Array(wavBytes(samples))], { type: 'audio/wav' }), 'chunk.wav')
    for (const [k, v] of Object.entries(fields)) form.set(k, v)
    used = await t.url()
    const ms = typeof t.timeoutMs === 'function' ? t.timeoutMs(samples.length) : t.timeoutMs ?? requestTimeoutMs(samples.length)
    return fetchFn(`${used}/inference`, { method: 'POST', body: form, signal: o.signal ? AbortSignal.any([o.signal, AbortSignal.timeout(ms)]) : AbortSignal.timeout(ms) })
  }
  let res: Response | undefined
  let t0 = 0
  for (let tries = 0; !res; tries++) {
    try { t0 = Date.now(); res = await send() } catch (err) {
      o.signal?.throwIfAborted()
      const reason = err instanceof Error && err.name === 'TimeoutError' ? 'timeout' : 'gone'
      if (tries >= 2 || !(await t.recover?.(reason, used).catch(() => false))) throw err
    }
  }
  if (res.ok && o.timed) t.onTimed?.(samples.length, Date.now() - t0, used)
  // (the answer's body is let go, or it is still being received when the request's time runs out)
  if (!res.ok) { await res.body?.cancel().catch(() => {}); throw new Error(`${o.name ?? 'whisper-server'} answered ${res.status}`) }
  return res.json()
}

/** a server's segments as lines on meeting time, less what was never said (noise tags, the prompt read back, stock lines over a faint sound) */
function linesOf(c: Chunk, segments: Heard[], prompt: string): Line[] {
  // under 300 ms of clearly loud audio: a faint sound, where whisper's stock lines are made up
  const faint = c.clearMs !== undefined && c.clearMs < MIN_CLEAR_MS
  const lines: Line[] = []
  for (const s of wholeSegments(segments)) {
    const said = s.text.replace(/\s+/g, ' ').trim()
    // names from the prompt read back as a speaker label ("Eric and Sam Lee: so..."): the speech after it stays
    const text = withoutPromptLabel(said, prompt)
    if (!text || NOISE.test(text)) continue
    if ((s.no_speech_prob ?? 0) > 0.6 && (s.avg_logprob ?? 0) < -1) continue
    // read back from the prompt, or a stock line over a faint sound: whisper had nothing to read
    // a subtitle credit is never said in a meeting, faint or not
    if (isPromptEcho(text, prompt) || isSubtitleCredit(text) || (faint && isSilenceGuess(text))) continue
    // the label's words (through the one carrying its colon) go with it
    const kept = text === said ? s.words : s.words?.slice((s.words.findIndex((w) => w.word.includes(':')) + 1) || 0)
    const words = kept?.map((w) => ({ text: w.word, startMs: Math.round(c.startMs + w.start * 1000), endMs: Math.round(c.startMs + w.end * 1000) }))
    lines.push({ track: c.track, startMs: Math.round(c.startMs + s.start * 1000), endMs: Math.round(c.startMs + s.end * 1000), text, ...(words?.length ? { words } : {}) })
  }
  return lines
}

export type ParakeetReading = { lines: Line[]; text: string; /** the server's own text: spaced right around numbers, which the tokens can lose ("at10") */ said: string; /** it reads like a language Parakeet doesn't know (asr/parakeet.ts garbageSignal) */ flagged: boolean; meanLogprob: number | null; tokensPerSecond: number }

/**
 * Sends a chunk to parakeet-server and makes lines of its tokens: the same shape whisper's lines have (times on meeting
 * time, words with their own). Parakeet takes no prompt and has one way of reading, so a partial is the same request.
 * Never more than 15 s in one pass.
 */
export function createParakeetReader(t: Target, o: { signal?: AbortSignal; fetchFn?: typeof fetch } = {}): (c: Chunk, opt?: { partial?: boolean }) => Promise<ParakeetReading> {
  return async (c, opt) => {
    const tokens: ParakeetToken[] = []
    const said: string[] = []
    for (const pass of parakeetPasses(c.samples)) {
      const body = (await post(t, pass.samples, {}, { ...o, timed: !opt?.partial, name: 'parakeet-server' })) as { tokens?: ParakeetToken[]; text?: string }
      said.push(String(body.text ?? ''))
      const at = pass.offset / 16000
      for (const k of body.tokens ?? []) tokens.push({ text: String(k.text ?? ''), start: at + Number(k.start), end: at + Number(k.end), logprob: Number(k.logprob) })
    }
    const lines = linesOf(c, parakeetSegments(tokens), '')
    // tokens a second of clear speech where that is known: a chunk is cut at pauses of 1 s, so a slow talker's shorter pauses are in it
    const spoken = (c.clearMs ?? 0) >= GARBAGE_MIN_CLEAR_MS ? c.clearMs! / 1000 : c.samples.length / 16000
    return { lines, text: joinSaid(lines.map((l) => l.text)), said: joinSaid(said), ...garbageSignal(tokens, spoken) }
  }
}

/** Cohere misreads clips under 4 s: a shorter chunk is sent with the audio before it on its track */
export const COHERE_MIN_MS = 4000
/**
 * Cohere has no repeat guard: a loop runs on to 512 tokens. Its tokens are capped by the audio's length instead (the
 * 6 of its prompt, and 12 a second: fast speech is about 4 words a second, and Japanese about 8 characters), and a
 * reading that hits the cap is taken for a loop.
 */
export const cohereMaxTokens = (seconds: number): number => Math.min(512, 6 + Math.ceil(seconds * 12))
/** failures of cohere-server in a row on a track before the next reader in the table takes the track for the rest of the meeting */
export const COHERE_FAILURES = 2

/**
 * A chunk under 4 s with the end of the audio before it on its track in front (silence where there is none), and
 * how many seconds were put in front: Cohere's words there are not the chunk's.
 */
export function leadIn(samples: Float32Array, before: Float32Array | undefined): { samples: Float32Array; leadS: number } {
  const min = (COHERE_MIN_MS / 1000) * 16000
  if (samples.length >= min) return { samples, leadS: 0 }
  const out = new Float32Array(min)
  const lead = min - samples.length
  const from = before ? before.subarray(Math.max(0, before.length - lead)) : new Float32Array(0)
  out.set(from, lead - from.length)
  out.set(samples, lead)
  return { samples: out, leadS: lead / 16000 }
}

/**
 * Exact zeros (lead-in padding, a muted stretch) as a faint hiss, about -70 dBFS: on digital silence Cohere makes up
 * looping text in the language it was told, while on hiss it writes nothing. Seeded, so the same chunk reads the same.
 */
export function unzeroed(samples: Float32Array): Float32Array {
  if (!samples.includes(0)) return samples
  const out = samples.slice()
  let seed = 1
  for (let i = 0; i < out.length; i++) {
    if (out[i] !== 0) continue
    seed = (seed * 16807) % 2147483647
    out[i] = (seed & 1 ? 1 : -1) * (0.00015 + (seed % 1000) * 0.0000003)
  }
  return out
}

/** a sentence's end in a language written without spaces: its full-width marks (and closers after them), or an ASCII
 *  full stop not between digits (1.26% and 15.5% stay whole, Model 3. ends a sentence) */
const UNSPACED_SENTENCE_END = /[。！？!?…]+[」』”’）)\]】》]*|\.(?=\s|$|[^\x00-\x7F])/gu

/** the half-width marks a model writes in Chinese and Japanese text, and their full-width forms */
const FULL_WIDTH_MARKS: Record<string, string> = { ',': '，', '.': '。', '!': '！', '?': '？', ';': '；', ':': '：', '(': '（', ')': '）' }

/**
 * Full-width marks where a model wrote half-width ones beside Chinese or Japanese text (Cohere writes "还可以,但是呢?").
 * Numbers (1.26%, 15.5%), Latin text (Model 3, OK.) and a row of dots stay as they are. comma: 、 for Japanese, ， for Chinese.
 * Every mark keeps its length, so places found in the text before this still fit after it.
 */
function fullWidthMarks(text: string, comma: string): string {
  let out = ''
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    const mark = ch === ',' ? comma : FULL_WIDTH_MARKS[ch]
    const dots = ch === '.' && (text[i - 1] === '.' || text[i + 1] === '.')
    out += mark && !dots && (unspaced(text[i - 1]) || unspaced(text[i + 1])) ? mark : ch
  }
  return out
}

type Word = { text: string; start: number; end: number }

/**
 * Where each of Cohere's words sits in its full text, one after another ([from, to) in it). Its Chinese and Japanese
 * words drop the punctuation and miss characters the text has, so each is matched character by character; a word not
 * found there goes.
 */
function placed(text: string, words: Word[]): Array<Word & { from: number; to: number }> {
  const out: Array<Word & { from: number; to: number }> = []
  let at = 0
  for (const w of words) {
    let from = -1, p = at
    for (const ch of w.text.trim()) {
      const i = text.indexOf(ch, p)
      if (i < 0) { from = -1; break }
      if (from < 0) from = i
      p = i + ch.length
    }
    if (from >= 0) { out.push({ ...w, from, to: p }); at = p }
  }
  return out
}

/**
 * Chinese and Japanese as lines: the full text with its punctuation (full-width, comma as Chinese or Japanese writes it),
 * a line per sentence. Each word takes the full text up to the next word, so punctuation and characters its words lost
 * come back; a sentence end between two words goes with the first. A short chunk's lead-in text is left out; seconds is
 * the chunk's own length.
 */
function unspacedSegments(text: string, words: Word[], leadS: number, seconds: number, comma: string): HeardSegment[] {
  const full = fullWidthMarks(text, comma)
  const ends = [...full.matchAll(UNSPACED_SENTENCE_END)].map((m) => ({ at: m.index, end: m.index + m[0].length }))
  let ws = placed(text, words)
  if (!ws.length) {
    // no word times (their alignment failed): a word per sentence, sharing the chunk's time by their length
    const cuts = [0, ...ends.map((e) => e.end), text.length]
    let t = leadS
    ws = placed(text, cuts.slice(1).map((b, i) => text.slice(cuts[i], b)).filter((s) => s.trim())
      .map((s) => ({ text: s, start: t, end: (t += (seconds * s.length) / text.length) })))
  }
  // where each word's text starts: after the last sentence end since the word before, else before the spaces in front of it
  const cuts = ws.map((w, i) => {
    if (!i) return 0
    const last = ends.filter((e) => e.at >= ws[i - 1].to && e.end <= w.from).at(-1)
    let b = w.from
    while (!last && b > ws[i - 1].to && /\s/.test(full[b - 1])) b--
    return last?.end ?? b
  })
  cuts.push(full.length)
  const out: HeardSegment[] = []
  let open: HeardSegment | undefined
  ws.forEach((w, i) => {
    // a short chunk's lead-in (leadIn): what was said there is not this chunk's text
    if ((w.start + w.end) / 2 < leadS) return
    const word = { word: full.slice(cuts[i], cuts[i + 1]), start: Math.max(0, w.start - leadS), end: Math.max(0, w.end - leadS) }
    if (!open) { open = { start: word.start, end: word.end, text: '', words: [] }; out.push(open) }
    open.text += word.word
    open.end = word.end
    open.words!.push(word)
    if (ends.some((e) => e.end === full.slice(0, cuts[i + 1]).trimEnd().length)) open = undefined
  })
  return out
}

/**
 * Sends a chunk to cohere-server, always told the language (a code from the routing table), and makes lines of its
 * words like Parakeet's. Chinese and Japanese, whose words lose their punctuation, are made of its full text instead.
 * null: the reading ran into the token cap (a loop), so the next reader should read the chunk.
 */
export function createCohereReader(t: Target, o: { signal?: AbortSignal; fetchFn?: typeof fetch } = {}) {
  return async (c: Chunk, language: string, before?: Float32Array, opt?: { partial?: boolean }): Promise<Line[] | null> => {
    const { samples: led, leadS } = leadIn(c.samples, before)
    const samples = unzeroed(led)
    const body = (await post(t, samples, { language, max_tokens: String(cohereMaxTokens(samples.length / 16000)) }, { ...o, timed: !opt?.partial, name: 'cohere-server' })) as { text?: string; truncated?: boolean; words?: Array<{ text: string; start: number; end: number }> }
    if (body.truncated) return null
    // Chinese and Japanese are written without spaces between words
    const unspaced = language === 'zh' || language === 'ja'
    const text = body.text?.trim() ?? ''
    if (unspaced) return linesOf(c, unspacedSegments(text, body.words ?? [], leadS, samples.length / 16000 - leadS, language === 'ja' ? '、' : '，'), '')
    // no word times (their alignment failed): the whole text over the chunk
    const words = body.words?.length ? body.words : text ? [{ text, start: leadS, end: samples.length / 16000 }] : []
    const tokens = words.filter((w) => (w.start + w.end) / 2 >= leadS)
      .map((w) => ({ text: `▁${w.text}`, start: Math.max(0, w.start - leadS), end: Math.max(0, w.end - leadS), logprob: 0 }))
    return linesOf(c, parakeetSegments(tokens), '')
  }
}

/** failures of tinyasr-server in a row on a track before whisper takes the track for the rest of the meeting */
export const TINYASR_FAILURES = 2

/** Sends a chunk to tinyasr-server, told the language and which model has it, and makes lines of its words */
export function createTinyasrReader(t: Target, o: { signal?: AbortSignal; fetchFn?: typeof fetch } = {}) {
  return async (c: Chunk, language: string, model: string, opt?: { partial?: boolean }): Promise<Line[]> => {
    // a partial is read greedily
    const body = (await post(t, c.samples, { language: tinyasrCode(language), model, ...(opt?.partial ? { beam: '1' } : {}) }, { ...o, timed: !opt?.partial, name: 'tinyasr-server' })) as { words?: TinyasrWord[] }
    return linesOf(c, tinyasrSegments(body.words ?? []), '')
  }
}

/**
 * Sends chunks to whisper-server's /inference. Auto-detecting the language on every short chunk flips on short sentences,
 * so once a track has been heard clearly in one language, later chunks on it are told that language.
 * An empty or garbled answer on a locked track asks again with the language open; the lock goes only if that hears something.
 * People switch languages too: whisper still guesses each chunk's language from the audio, so a line clearly in another
 * one is read again in it, and two such lines in a row move the lock (one, like a name or a quote, doesn't).
 *
 * With Parakeet (o.parakeet), the language decides who reads a track: Parakeet where it covers the language picked
 * (English only) or the one the track is locked on, whisper otherwise. A chunk Parakeet reads like a language it
 * doesn't know (5 s or more, flagged) is read by whisper instead; when whisper hears a language Parakeet doesn't cover
 * in a few of those in a row, the track goes back to whisper: for good when the language was picked, to be heard
 * again when it was detected. A short sound on the other side that Parakeet is unsure of goes to whisper too, which
 * writes nothing where it hears no speech (a notification, a screenshot).
 */
export function createTranscriber(o: Opts): Transcribe {
  const locked: Partial<Record<Track, string>> = {}
  /** lines in a row a locked track was clearly heard in another language */
  const strays: Partial<Record<Track, number>> = {}
  const pk = o.parakeet
  const readParakeet = pk && createParakeetReader(pk, { signal: o.signal, fetchFn: o.fetchFn })
  /**
   * whisper that hears a track's language (and reads it meanwhile): the small one where there is one, until whisper on
   * the graphics card took both tracks over (#437: the small one on the processor could not keep up)
   */
  const hears = (): Target => (pk?.handedOff?.() ? o : pk?.lid ?? o)
  const watch = garbageWatch<Track>()
  /** tracks Parakeet could not read although their language was picked: whisper keeps them */
  const fell: Partial<Record<Track, boolean>> = {}
  /** with Parakeet: how much of an unlocked track was clearly heard in one language so far */
  const evidence: Partial<Record<Track, { language: string; ms: number }>> = {}
  const reader: Partial<Record<Track, Engine>> = {}
  /** parakeet-server's failures in a row per track, and whether it ever answered in this meeting */
  const failures: Partial<Record<Track, number>> = {}
  let answered = false
  const toldUncovered = new Set<string>()
  const uncovered = (language: string) => {
    if (!pk || toldUncovered.has(language)) return
    toldUncovered.add(language)
    try { pk.onUncovered?.(language) } catch (e) { console.error('noting a language Parakeet does not cover failed', e) }
  }
  const co = o.cohere
  const readCohere = co && createCohereReader(co, { signal: o.signal, fetchFn: o.fetchFn })
  /** tracks Cohere failed on twice in a row: the next reader in the table keeps them */
  const coFell: Partial<Record<Track, boolean>> = {}
  const coFailures: Partial<Record<Track, number>> = {}
  let coAnswered = false
  /** the end of the audio last read on each track: a short chunk goes to Cohere after it (leadIn) */
  const tails: Partial<Record<Track, Float32Array>> = {}
  let toldWanted = false
  const tiny = o.tinyasr
  const readTinyasr = tiny && createTinyasrReader(tiny, { signal: o.signal, fetchFn: o.fetchFn })
  /** tracks TinyASR failed on twice in a row: whisper keeps them */
  const tinyFell: Partial<Record<Track, boolean>> = {}
  const tinyFailures: Partial<Record<Track, number>> = {}
  let tinyAnswered = false
  const tinyWanted = new Set<string>()
  const tinyModel = (language: string | undefined): string | undefined => { const code = tiny && codeOf(language); return code ? tiny.modelFor(code) : undefined }
  const best = (track: Track, language: string | undefined, skip?: Engine) =>
    engineFor({ tinyasr: !tinyFell[track] && !!tinyModel(language), parakeet: !!pk, cohere: !!co && !coFell[track], language, fellBack: fell[track] || !!pk?.handedOff?.(), skip })
  /** who reads a track in this language; skip: a reader set aside for this chunk only (not told) */
  const route = (track: Track, language: string | undefined, skip?: Engine): Engine => {
    const r = best(track, language, skip)
    if (!co && !toldWanted && cohereFirst(language)) {
      toldWanted = true
      try { o.wantCohere?.() } catch (e) { console.error('asking for Cohere failed', e) }
    }
    const code = tiny && codeOf(language)
    if (code && !tinyWanted.has(code) && !tiny.modelFor(code)) {
      tinyWanted.add(code)
      try { tiny.onWanted?.(code) } catch (e) { console.error('asking for a TinyASR model failed', e) }
    }
    // not known yet: whisper only hears the language, nobody has the track
    if ((pk || co || tiny) && language && !skip && reader[track] !== r.engine) { reader[track] = r.engine; try { (pk ?? tiny)?.onEngine?.(track, r.engine, r.why) } catch (e) { console.error('telling who reads a track failed', e) } }
    return r.engine
  }
  /**
   * Cohere's lines for a chunk in this language, or null when it gave none: it looped (ran into its token cap), or
   * cohere-server failed (it won't start, crashed, answered with an error). The next reader in the table then reads
   * the chunk, so no audio goes unread over it. Two failures in a row and that reader keeps the track for the rest of
   * the meeting.
   */
  /** heard: the track's language as onLanguage names it, for a finished chunk read in it */
  const viaCohere = async (c: Chunk, language: string, opt?: { partial?: boolean; heard?: string }): Promise<Line[] | null> => {
    try {
      const lines = await readCohere!(c, codeOf(language)!, tails[c.track], opt)
      coFailures[c.track] = 0
      coAnswered = true
      if (lines?.length && opt?.heard && !opt.partial) o.onLanguage?.(c.track, opt.heard, joinSaid(lines.map((l) => l.text)).length, true)
      if (!lines) console.warn(`ASR ${c.track}: Cohere ran into its token cap on ${Math.round(c.samples.length / 16)} ms (a loop): the next reader reads this chunk`)
      return lines
    } catch (error) {
      // stopped by the person: nothing failed
      o.signal?.throwIfAborted()
      const n = (coFailures[c.track] = (coFailures[c.track] ?? 0) + 1)
      const last = n >= COHERE_FAILURES
      console.warn(`ASR ${c.track}: cohere-server failed (${error instanceof Error ? error.message : String(error)}): the next reader reads this chunk${last ? ', and the track for the rest of this meeting' : ''}`)
      if (last && !coFell[c.track]) {
        coFell[c.track] = true
        try { co!.onFailed?.({ track: c.track, error, never: !coAnswered }) } catch (e) { console.error('telling that Cohere failed did not work', e) }
        route(c.track, language)
      }
      return null
    }
  }

  /** TinyASR's lines for a chunk in this language, or null when tinyasr-server failed: whisper then reads the chunk (as viaCohere) */
  const viaTinyasr = async (c: Chunk, language: string, opt?: { partial?: boolean; heard?: string }): Promise<Line[] | null> => {
    try {
      const lines = await readTinyasr!(c, codeOf(language)!, tinyModel(language)!, opt)
      tinyFailures[c.track] = 0
      tinyAnswered = true
      if (lines.length && opt?.heard && !opt.partial) o.onLanguage?.(c.track, opt.heard, joinSaid(lines.map((l) => l.text)).length, true)
      return lines
    } catch (error) {
      // stopped by the person: nothing failed
      o.signal?.throwIfAborted()
      const n = (tinyFailures[c.track] = (tinyFailures[c.track] ?? 0) + 1)
      const last = n >= TINYASR_FAILURES
      console.warn(`ASR ${c.track}: tinyasr-server failed (${error instanceof Error ? error.message : String(error)}): the next reader reads this chunk${last ? ', and the track for the rest of this meeting' : ''}`)
      if (last && !tinyFell[c.track]) {
        tinyFell[c.track] = true
        try { tiny!.onFailed?.({ track: c.track, error, never: !tinyAnswered }) } catch (e) { console.error('telling that TinyASR failed did not work', e) }
        route(c.track, language)
      }
      return null
    }
  }

  const call = async (c: Chunk, language: string, partial = false, guess = !partial, target: Target = o): Promise<{ lines: Line[]; text: string; language: string; prob: number }> => {
    const prompt = o.prompt?.() ?? ''
    const fields: Record<string, string> = { response_format: 'verbose_json', language, temperature: '0.0', no_timestamps: 'false' }
    // a partial is read once, greedily: a few times faster than the server's beam search, good enough for a first look
    if (partial) { fields.beam_size = '1'; fields.best_of = '1' }
    // a language guess nobody reads costs a second pass of the encoder, about a third of the request
    if (!guess) fields.no_language_probabilities = 'true'
    if (prompt) fields.prompt = prompt
    const body = (await post(target, c.samples, fields, { signal: o.signal, fetchFn: o.fetchFn, timed: !partial })) as Verbose
    const lines = linesOf(c, body.segments ?? [], prompt)
    return { lines, text: joinSaid(lines.map((l) => l.text)), language: body.detected_language ?? body.language ?? 'auto', prob: body.detected_language_probability ?? 0 }
  }

  /**
   * Parakeet's reading of a finished chunk, or null when whisper should read it instead: it reads like a language
   * Parakeet doesn't know, and the chunk is long enough to say so (5 s, with someone clearly talking).
   */
  /**
   * Parakeet's reading, or 'failed' when parakeet-server would not give one (it won't start, crashed, answered with an
   * error): whisper then reads the chunk, so no audio goes unread over it. Two failures in a row and whisper keeps the
   * track for the rest of the meeting.
   */
  const tryParakeet = async (c: Chunk, opt?: { partial?: boolean }): Promise<ParakeetReading | 'failed'> => {
    try {
      const p = await readParakeet!(c, opt)
      failures[c.track] = 0
      answered = true
      return p
    } catch (error) {
      // stopped by the person: nothing failed
      o.signal?.throwIfAborted()
      const n = (failures[c.track] = (failures[c.track] ?? 0) + 1)
      const last = n >= PARAKEET_FAILURES
      console.warn(`ASR ${c.track}: parakeet-server failed (${error instanceof Error ? error.message : String(error)}): whisper reads this chunk${last ? ', and the track for the rest of this meeting' : ''}`)
      if (last && !fell[c.track]) {
        fell[c.track] = true
        try { pk!.onFailed?.({ track: c.track, error, never: !answered }) } catch (e) { console.error('telling that Parakeet failed did not work', e) }
      }
      return 'failed'
    }
  }
  /**
   * A short sound on the other side that Parakeet read unsurely (asr/parakeet.ts shortAndUnsure): whisper reads it
   * instead, and a system sound comes back empty. Not the mic: in a room Parakeet is unsure of real short lines too,
   * and whisper's detector misses some of them. Too short to say anything about the track's language.
   */
  const withoutBlip = async (c: Chunk, p: ParakeetReading, language: string): Promise<ParakeetReading> => {
    if (c.track !== 'them' || !p.text.trim() || !shortAndUnsure(c, p.meanLogprob)) return p
    try {
      const r = await call(c, language, false, false)
      // whisper's own made-up lines on a short sound: a stock line where Parakeet heard other words (asr/phantom.ts)
      const levels = c.levels, heard = r.lines.length
      if (levels) r.lines = r.lines.filter((l) => !isPhantom({ text: l.text, level: lineLevel(levels, c.startMs, l.startMs, l.endMs), language, otherReading: p.text }))
      r.text = joinSaid(r.lines.map((l) => l.text))
      console.info(`ASR ${c.track}: Parakeet is unsure of a short sound (mean log-probability ${p.meanLogprob!.toFixed(2)}, ${Math.round(c.samples.length / 16)} ms): whisper ${r.text.trim() ? 'reads it' : heard ? 'writes only a made-up line, so it gets no line' : 'hears no speech in it, so it gets no line'}`)
      return { ...p, lines: r.lines, text: r.text }
    } catch (error) {
      o.signal?.throwIfAborted()
      // whisper is not there to ask: Parakeet's reading stays
      console.warn(`ASR ${c.track}: whisper could not check a short sound (${error instanceof Error ? error.message : String(error)})`)
      return p
    }
  }
  /** language: the one picked, or the one the track is locked on */
  const viaParakeet = async (c: Chunk, language: string): Promise<ParakeetReading | null | 'failed'> => {
    const p = await tryParakeet(c)
    if (p === 'failed') return p
    if (!judgeable(c)) return withoutBlip(c, p, language)
    if (!p.flagged) { watch.saw(c.track, false); return p }
    console.warn(`ASR ${c.track}: Parakeet's reading looks like a language it doesn't know (mean log-probability ${p.meanLogprob === null ? 'none' : p.meanLogprob.toFixed(2)}, ${p.tokensPerSecond.toFixed(1)} tokens a second): whisper reads this chunk`)
    return null
  }
  /**
   * whisper read a chunk Parakeet could not: did it hear a language Parakeet doesn't cover? Only then does the chunk
   * count against Parakeet (in a noisy room it is unsure of a language it knows now and then). true: a few in a row,
   * the track leaves Parakeet.
   */
  const givesUp = (c: Chunk, heard: string, prob: number): boolean => {
    // whisper only guessing (hold music, noise) says nothing about the language
    if (heard === 'auto' || parakeetCovers(heard) || prob < MIN_LOCK_PROB) return false
    const gaveUp = watch.saw(c.track, true)
    if (gaveUp) { console.warn(`ASR ${c.track}: whisper hears ${heard} where Parakeet could not read, several chunks in a row: Parakeet leaves this track`); uncovered(heard) }
    return gaveUp
  }

  const read: Transcribe = async (c, opt) => {
    const forced = o.language?.()
    if (forced) {
      let engine = route(c.track, forced)
      if (engine === 'tinyasr') {
        const lines = await viaTinyasr(c, forced, { ...opt, heard: languageName(forced) })
        if (lines) return lines
        engine = route(c.track, forced, 'tinyasr')
      }
      if (engine === 'cohere') {
        const lines = await viaCohere(c, forced, { ...opt, heard: languageName(forced) })
        if (lines) return lines
        engine = route(c.track, forced, 'cohere')
      }
      if (engine === 'parakeet') {
        const p = opt?.partial ? await tryParakeet(c, opt) : await viaParakeet(c, forced)
        if (p && p !== 'failed') {
          if (!opt?.partial && p.text.trim()) o.onLanguage?.(c.track, languageName(forced), p.text.length, true)
          return p.lines
        }
        if (p === null) {
          // whisper reads it in the language picked, and says which language it hears in the audio
          const r = await call(c, forced, false, true)
          if (givesUp(c, r.language, r.prob)) { fell[c.track] = true; route(c.track, forced) }
          if (r.text.trim() && !isGarbled(r.text)) o.onLanguage?.(c.track, languageName(forced), r.text.length, true)
          return r.lines
        }
        // parakeet-server failed: whisper reads this chunk like any other in the language picked
        route(c.track, forced)
      }
      // the person said which language it is: nothing to detect, lock or look at again
      const r = await call(c, forced, !!opt?.partial, false)
      if (!opt?.partial && r.text.trim() && !isGarbled(r.text)) o.onLanguage?.(c.track, languageName(forced), r.text.length, true)
      return r.lines
    }
    const had = locked[c.track]
    /** Parakeet has this track but not this chunk: whisper reads it with the language open, and the lock stays */
    let aside = false
    let engine = had && route(c.track, had)
    if (had && engine === 'tinyasr') {
      const lines = await viaTinyasr(c, had, { ...opt, heard: had })
      if (lines) return lines
      engine = route(c.track, had, 'tinyasr')
    }
    if (had && engine === 'cohere') {
      const lines = await viaCohere(c, had, { ...opt, heard: had })
      if (lines) return lines
      engine = route(c.track, had, 'cohere')
    }
    if (had && engine === 'parakeet') {
      const p = opt?.partial ? await tryParakeet(c, opt) : await viaParakeet(c, had)
      if (p && p !== 'failed') {
        if (!opt?.partial && p.text.trim()) o.onLanguage?.(c.track, had, p.text.length, true)
        return p.lines
      }
      // unsure of the language: whisper hears it again. parakeet-server failed: whisper reads it in the locked language
      if (p === null) aside = true
      else route(c.track, had)
    }
    // a partial neither locks the language nor counts towards it: the finished line does
    const listener = hears()
    if (opt?.partial) return (await call(c, had ?? 'auto', true, false, had ? o : listener)).lines
    let r = await call(c, aside || !had ? 'auto' : had, false, true, aside || !had ? listener : o)
    // whisper clearly heard a language Cohere reads first: Cohere's reading of the chunk, in that language, is the better one
    let told = false
    // (the same with TinyASR; one whisper heard before its model was there is asked for now, not only once the track is locked)
    if (tiny && !aside && !had && r.language !== 'auto' && r.text.trim() && r.prob >= MIN_LOCK_PROB && route(c.track, r.language) === 'tinyasr') {
      const lines = await viaTinyasr(c, r.language)
      if (lines) { r = { ...r, lines, text: joinSaid(lines.map((l) => l.text)) }; told = true }
    }
    if (co && !told && !aside && !had && r.language !== 'auto' && r.text.trim() && r.prob >= MIN_LOCK_PROB && best(c.track, r.language).engine === 'cohere') {
      const lines = await viaCohere(c, r.language)
      if (lines) { r = { ...r, lines, text: joinSaid(lines.map((l) => l.text)) }; told = true }
    }
    if (pk && !told && (aside || !had) && r.language !== 'auto' && r.text.trim()) {
      if (parakeetCovers(r.language) && !aside && r.prob >= MIN_LOCK_PROB) {
        // whisper clearly heard a language Parakeet covers: Parakeet's reading of the chunk is the better one, unless
        // it looks unsure itself (the track is not locked yet, so even a short chunk's doubt counts here)
        const p = fell[c.track] ? 'failed' : await tryParakeet(c)
        if (p !== 'failed' && p.text.trim() && !p.flagged) r = { ...r, lines: p.lines, text: p.text }
      } else if (!parakeetCovers(r.language) && !isGarbled(r.text) && r.prob >= MIN_LOCK_PROB) uncovered(r.language)
      if (!parakeetCovers(r.language) && listener !== o && !isGarbled(r.text)) {
        // the small whisper only heard which language it is: the bigger one reads it
        const again = await call(c, r.language)
        if (again.text.trim() && !isGarbled(again.text)) r = { ...again, language: r.language, prob: Math.max(again.prob, r.prob) }
      }
    }
    if (aside) {
      if (!givesUp(c, r.language, r.prob)) {
        if (r.language !== 'auto' && r.text.trim() && !isGarbled(r.text)) o.onLanguage?.(c.track, r.language, r.text.length, true)
        return r.lines
      }
      // a few in a row in a language Parakeet doesn't cover: the track is heard again from scratch, like one never
      // locked, starting with this chunk
      delete locked[c.track]; delete evidence[c.track]; delete reader[c.track]
    }
    /** the lock this chunk was read under (none once Parakeet gave the track up) */
    const was = aside ? undefined : had
    if (was && isGarbled(r.text)) {
      const open = await call(c, 'auto')
      // nothing in any language (VAD found no speech, or only made-up lines): the lock stays
      if (open.text.trim()) { delete locked[c.track]; r = open }
    }
    // told the locked language, yet clearly in another: read again in that one, and after a few such lines follow it
    if (was && locked[c.track] === was && r.language !== 'auto' && r.language !== was && r.prob >= SWITCH_PROB && tokens(r.text).length >= MIN_LOCK_TOKENS) {
      const heard = r.language
      const again = await call(c, heard)
      if (again.text.trim() && !isGarbled(again.text)) {
        r = { ...again, language: heard, prob: Math.max(again.prob, r.prob) }
        strays[c.track] = (strays[c.track] ?? 0) + 1
        if (strays[c.track]! >= SWITCH_LINES) { locked[c.track] = heard; strays[c.track] = 0; lockedOn(c.track, heard) }
      }
    } else if (r.language === was) strays[c.track] = 0
    if (r.language !== 'auto' && r.text.trim() && !isGarbled(r.text)) o.onLanguage?.(c.track, r.language, r.text.length, !!was)
    if (!locked[c.track] && r.language !== 'auto' && r.prob >= MIN_LOCK_PROB && !isGarbled(r.text) && tokens(r.text).length >= MIN_LOCK_TOKENS) {
      const e = evidence[c.track]?.language === r.language ? evidence[c.track]! : { language: r.language, ms: 0 }
      e.ms += c.samples.length / 16
      evidence[c.track] = e
      // without Parakeet (or TinyASR) the first clear chunk locks, as it always did
      if (!(pk || tiny) || e.ms >= PARAKEET_LOCK_MS) { locked[c.track] = r.language; delete evidence[c.track]; lockedOn(c.track, r.language) }
    }
    return r.lines
  }

  /**
   * A short line on the other side with no speech under it was made up by the model (asr/phantom.ts): it goes, so nobody
   * is given words they never said. Not the mic: in a room the person's own quiet lines are real.
   */
  return async (c, opt) => {
    const lines = await read(c, opt)
    if (co && !opt?.partial) tails[c.track] = c.samples.slice(-(COHERE_MIN_MS / 1000) * 16000)
    const levels = c.levels
    if (c.track !== 'them' || !levels) return lines
    const language = o.language?.() ?? locked[c.track] ?? evidence[c.track]?.language
    const kept = lines.filter((l) => !isPhantom({ text: l.text, level: lineLevel(levels, c.startMs, l.startMs, l.endMs), language }))
    if (!opt?.partial && kept.length < lines.length) console.info(`ASR ${c.track}: ${lines.length - kept.length} short line(s) with no speech under them dropped`)
    return kept
  }

  /** a track is locked on a language: that says who reads it from here on */
  function lockedOn(track: Track, language: string) {
    watch.reset(track)
    if (route(track, language) === 'whisper' && !parakeetCovers(language)) uncovered(language)
  }
}
