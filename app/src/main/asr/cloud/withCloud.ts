import type { SpeechVendor } from '../../../shared/speechCloud'
import { joinSaid } from '../../../shared/said'
import type { Chunk } from '../chunker'
import { isPhantom, lineLevel } from '../phantom'
import { isMadeUp, MIN_CLEAR_MS, wavBytes, type Line, type Transcribe } from '../transcribe'
import { CloudError, type CloudFailure, type CloudReading, type CloudWord } from './types'
import { ADAPTERS, speaks } from './vendors'

export type CloudSession = {
  cloud: () => ({ vendor: SpeechVendor; key: string }) | undefined
  languages: () => string[]
  fetchFn: typeof fetch
  signal?: AbortSignal
  onHeard?(language: string, chars: number): void
  onProblem?(vendor: SpeechVendor, kind: CloudFailure): void
  onAnswered?(vendor: SpeechVendor): void
  /** the vendor doesn't transcribe what is spoken: told once per vendor */
  onUnspoken?(vendor: SpeechVendor): void
  /** the service is not used for a chunk: none picked, it doesn't know the language, or there is no time to wait for it */
  onUnusable?(): void
  /** a chunk worth sending was read on this computer, and gave lines */
  onReadHere?(): void
  /** lines are waiting: the chunk stays on this computer */
  hurried?(): boolean
}

const TIMEOUT_MS = 12_000
/** Soniox is asked for its answer until it has one */
const SONIOX_TIMEOUT_MS = 20_000
const RATE_WAIT_MS = 10_000
const DOWN_AFTER = 2
const DOWN_MS = 60_000
/** half of the last requests failing sets the service aside too, once this many were made */
const WINDOW = 8
const MIN_SEEN = 6
/** refusals of the audio in a row before it is the service (or the request) that is at fault */
const REFUSED_AFTER = 3
/** a pause this long between two words starts a new line */
const PAUSE_MS = 700
const SENTENCE_END = /[.!?。！？…]["'”’)\]]*$/
const OPENER = /[¿¡("“‘«[\s]/
const OPENERS = /[¿¡(“‘«[\s]+$|\s"+$/

type Breaker = { dead?: boolean; until: number; fails: number; refused: number; answers: boolean[] }

const noted = (b: Breaker, ok: boolean) => { b.answers = [...b.answers, ok].slice(-WINDOW) }
const flaky = (b: Breaker) => b.answers.length >= MIN_SEEN && b.answers.filter((ok) => !ok).length * 2 >= b.answers.length

/** the reading as lines on meeting time: tight ones where word times are given, since the echo check compares line with line */
function linesFrom(c: Chunk, r: CloudReading): Line[] {
  const text = r.text.replace(/\s+/g, ' ').trim()
  if (!text) return []
  const dur = c.samples.length / 16
  const within = (ms: number) => Math.round(c.startMs + Math.max(0, Math.min(dur, ms)))
  const words: CloudWord[] = (r.words ?? []).filter((w) => w.text.trim())
  const timed = words.length > 0 && words.every((w) => Number.isFinite(w.startMs) && Number.isFinite(w.endMs))
  if (!timed) return [{ track: c.track, startMs: c.startMs, endMs: within(dur), text }]
  // lines are cut out of the whole text, which keeps the vendor's punctuation and spacing even where its words have none
  const at: number[] = []
  let from = 0
  for (const w of words) {
    const said = w.text.trim(), i = text.indexOf(said, from)
    if (i < 0) break
    at.push(i)
    from = i + said.length
  }
  const found = at.length === words.length
  const groups: Array<{ first: number; last: number; cut: number }> = [{ first: 0, last: 0, cut: 0 }]
  for (let i = 1; i < words.length; i++) {
    const before = found ? text.slice(at[i - 1], at[i]).replace(OPENERS, '') : words[i - 1].text.trim()
    if (words[i].startMs - words[i - 1].endMs >= PAUSE_MS || SENTENCE_END.test(before)) {
      // what opens a sentence ("¿", a quote) goes with the word after it
      let cut = found ? at[i] : 0
      while (found && cut > at[i - 1] + words[i - 1].text.trim().length && OPENER.test(text[cut - 1])) cut--
      groups.push({ first: i, last: i, cut })
    } else groups[groups.length - 1].last = i
  }
  return groups.map((g, k) => ({
    track: c.track, startMs: within(words[g.first].startMs), endMs: within(Math.max(words[g.last].endMs, words[g.first].startMs)),
    text: found ? text.slice(g.cut, groups[k + 1]?.cut ?? text.length).trim() : joinSaid(words.slice(g.first, g.last + 1).map((w) => w.text)),
  }))
}

/** what local lines are cleared of too (transcribe.ts, phantom.ts) */
function said(c: Chunk, lines: Line[], language: string | undefined): Line[] {
  const levels = c.levels
  return lines.filter((l) => l.text && !isMadeUp(l.text, false)
    && !(c.track === 'them' && levels && isPhantom({ text: l.text, level: lineLevel(levels, c.startMs, l.startMs, l.endMs), language })))
}

const tell = (f: () => void) => { try { f() } catch (e) { console.error('noting how cloud speech went failed', e) } }

/**
 * Finished chunks are read by the cloud service picked, and by this computer whenever it can't: the same chunk, so no
 * speech is lost. Quick readings of a chunk still being spoken stay on this computer.
 */
export function withCloud(local: Transcribe, o: CloudSession): Transcribe {
  /** per vendor and key: a new key typed during a meeting gets its own try */
  const breakers = new Map<string, Breaker>()
  const unspoken = new Set<SpeechVendor>()

  return async (c, opt) => {
    // nothing clearly said (or next to no audio): not worth billing, and this computer still reads it
    if (opt?.partial || c.samples.length < MIN_CLEAR_MS * 16 || (c.clearMs !== undefined && c.clearMs < MIN_CLEAR_MS)) return local(c, opt)
    let chosen: ReturnType<CloudSession['cloud']>
    try { chosen = o.cloud() } catch (e) { console.error('reading the cloud speech choice failed', e) }
    const here = async () => {
      const lines = await local(c, opt)
      if (lines.length) tell(() => o.onReadHere?.())
      return lines
    }
    const without = () => { tell(() => o.onUnusable?.()); return here() }
    if (!chosen) return without()
    const { vendor, key } = chosen
    const id = `${vendor}\n${key}`
    const b = breakers.get(id) ?? { until: 0, fails: 0, refused: 0, answers: [] }
    breakers.set(id, b)
    if (b.dead || Date.now() < b.until) return here()
    o.signal?.throwIfAborted()
    const timeout = AbortSignal.timeout(vendor === 'soniox' ? SONIOX_TIMEOUT_MS : TIMEOUT_MS)
    const signal = o.signal ? AbortSignal.any([o.signal, timeout]) : timeout
    let stop: (() => void) | undefined
    try {
      const languages = o.languages()
      if (!speaks(vendor, languages)) {
        if (!unspoken.has(vendor)) { unspoken.add(vendor); tell(() => o.onUnspoken?.(vendor)) }
        return without()
      }
      if (o.hurried?.()) return without()
      // the time limit holds even for an adapter that does not heed its signal
      const reading = await new Promise<CloudReading>((resolve, reject) => {
        stop = () => reject(signal.reason)
        signal.addEventListener('abort', stop, { once: true })
        ADAPTERS[vendor]({ wav: wavBytes(c.samples), key, languages, signal, fetchFn: o.fetchFn }).then(resolve, reject)
      })
      o.signal?.throwIfAborted()
      const language = reading.language?.split(/[-_]/)[0].toLowerCase() || (languages.length === 1 ? languages[0] : undefined)
      const lines = said(c, linesFrom(c, reading), language)
      b.fails = 0
      b.refused = 0
      noted(b, true)
      if (!b.dead) { if (!flaky(b)) b.until = 0; tell(() => o.onAnswered?.(vendor)) }
      // for the language the notes are written in: the main one where the vendor doesn't say
      const main = language ?? languages[0]
      if (main && lines.length) tell(() => o.onHeard?.(main, joinSaid(lines.map((l) => l.text)).length))
      return lines
    } catch (error) {
      o.signal?.throwIfAborted()
      const kind: CloudFailure = error instanceof CloudError ? error.kind : 'unavailable'
      console.warn(`ASR ${c.track}: ${vendor} could not read a chunk (${kind}: ${error instanceof Error ? error.message : String(error)}): this computer reads it`)
      let report = false
      if (kind === 'key' || kind === 'credit') { report = !b.dead; b.dead = true }
      else if (kind === 'audio') {
        // one bad piece of audio costs only itself; every piece refused is not the audio
        if (++b.refused >= REFUSED_AFTER) { report = true; b.until = Date.now() + DOWN_MS }
      } else {
        // a single hiccup is not worth telling anyone about
        noted(b, false)
        report = ++b.fails >= DOWN_AFTER || flaky(b)
        if (kind === 'rate') {
          const wait = (error as CloudError).retryAfterMs ?? RATE_WAIT_MS
          b.until = Date.now() + wait
          // a long wait is told at once: nothing is sent during it, so no second failure would come to say so
          if (wait >= DOWN_MS) report = true
        }
        // the count stays, so one more failure after the wait starts the next wait at once
        else if (report) b.until = Date.now() + DOWN_MS
      }
      if (report) tell(() => o.onProblem?.(vendor, kind))
    } finally {
      if (stop) signal.removeEventListener('abort', stop)
    }
    return here()
  }
}
