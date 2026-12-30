import { heldWords, sameWords, wordsPaused, MissingDictationModel, type DictationProblem, type DictationView } from '../../shared/dictation'
import { cleanSpoken } from '../../shared/cleanRead'
import { pcmLevel, micFloor, silentSpeech, speechSample, type MeterPacket, type SpeechAnchor } from '../../shared/speechWave'
import type { DictationDelivery } from './clipboard'
import { spellWords } from './words'
import { applyDictionary, type DictionaryEntry } from '../../shared/dictionary'
import { duckPurr, findPurr, outsidePurr } from './purr'
import { removeStartCue, startCueMs } from './startCue'
import { PARAKEET_MAX_PASS_S, parakeetPasses } from '../asr/parakeet'

export type { DictationView }

/** two escapes this close throw a dictation away (one alone is just a key for the app underneath) */
const ESCAPE_TWICE_MS = 800
/**
 * The longest a take runs: an hour at 16 kHz. A tap that's never finished ends there by itself, so the microphone
 * doesn't stay open for good, and the audio, held in memory until it is read, stays a size that reads in under a minute.
 */
export const MAX_SAMPLES = 60 * 60 * 16_000
/** the pill counts down the last 30 s before that */
export const MAX_WARN = 30 * 16_000
/** under this, the shortcut was pressed twice by mistake: nothing to read */
const TOO_SHORT = 16000 * 0.3
/** held at least this long, the shortcut is push to talk: letting go types it. Shorter is a tap: press again to finish */
export const HOLD_MS = 400
/** a take still being read when the next one starts is typed if its words come this soon after that press; later, Recent only */
const QUICK_MS = 2000
/** "Show what you're saying": a quick reading for every this much new audio, as a meeting's live words get */
const LIVE_EVERY = 16000 * 0.8
/** a quick reading slower than this means the computer is busy: the next one waits for as much new audio again */
const SLOW_LIVE_MS = 800
/** quick readings go on until one has heard this much quiet after the last sound of speech (a soft last syllable is under the meter's level), then stop until there is more */
const LIVE_TRAIL = 16000 * 0.5
/** the pill's dots come back for speech that lasts this long (four of the microphone's 64 ms pieces): a click or a key is shorter, the shortest word ("no") longer */
const SPOKE_FOR = 16000 * 0.2

/**
 * Capture one dictation, then read the complete recording and deliver it with the person's preferred spelling.
 */
export function createDictation(d: {
  hasSpeech(samples: Float32Array, signal: AbortSignal): Promise<boolean>
  /** Reads the final 16 kHz mono recording. */
  read(samples: Float32Array, signal: AbortSignal): Promise<string>
  /** the person's own words, spelled as typed (Settings → Language) */
  words(): string[]
  dictionary?(): DictionaryEntry[]
  /** the spoken language is English only: its fillers come out of every dictation, however short */
  english?(): boolean
  /** puts the text into the app in front */
  type(text: string, signal: AbortSignal, beforePaste: () => void): Promise<DictationDelivery>
  show(): void; hide(): void; doneSound(): void
  /** the pill's microphone */
  listen(signal: AbortSignal): void; stopListening(): void
  level(packet: MeterPacket): void
  send(view: DictationView): void
  /** a dictation started (true) or ended (false): other model work waits meanwhile */
  active?(on: boolean): void
  canStart?(): boolean
  /** starts the speech model if it isn't loaded: settles once it is (undefined: loaded already) */
  warm?(): Promise<void> | undefined
  save(text: string, ms: number): void
  /** "Show what you're saying" is on (Settings → Dictation options) */
  live?(): boolean
  /** a quick reading of the newest audio for the pill: shown, never typed or kept */
  quick?(samples: Float32Array, signal: AbortSignal): Promise<string>
}) {
  type Run = {
    chunks: Float32Array[]; length: number; firstSampleAt?: number
    /** when the start sound began (cueAt), and when the read looks for it to take it out (the Mac) */
    cueAt?: number; startCueRequestedAt?: number
    floor: number[]; speech: SpeechAnchor; abort: AbortController
    escapeAt: number; finishing: boolean
    /** when the next take started while this one was still being read */
    replacedAt?: number
    /** its start cue came back through the microphone: the cue is muted in a password field, so it didn't start in one */
    cueHeard?: boolean
    /** the words on the pill and how much of them was there before; undefined: the pill shows none */
    words?: string; held: number
    /** quick readings: none before the speech model is loaded, one at a time, the next once there is audio past quickFrom */
    ready: boolean; quickFrom: number; quick: AbortController; reading: boolean
    /** how much had been heard when the person last spoke, how far the newest finished quick reading reached, and whether the pill's dots rest */
    spokeAt: number; readTo: number; paused: boolean
    /** how much had been heard at the last sound of speech, however short, and how long the speech going on now has lasted */
    voiceAt: number; voiced: number
    /** in its last 30 s: when it ends by itself (epoch ms), for the pill's countdown */
    endsAt?: number
    /** how many quick readings came back, and the slowest (ms): what the live words cost, for the log */
    quickReads: number; quickSlowest: number
  }
  let run: Run | undefined
  // An older take may still be reading or pasting after the newest one ends.
  const olderTakes = new Set<Run>()
  let noteTimer: ReturnType<typeof setTimeout> | undefined
  let holding = false, pressedAt = 0
  /** when any take's words last started going into the app */
  let typedAt = 0

  const read = async (r: Run) => {
    const samples = new Float32Array(r.length)
    let offset = 0
    for (const chunk of r.chunks) { samples.set(chunk, offset); offset += chunk.length }
    const expected = r.startCueRequestedAt !== undefined && r.firstSampleAt !== undefined
      ? Math.round((r.startCueRequestedAt - r.firstSampleAt) * 16) : undefined
    const removed = expected !== undefined && removeStartCue(samples, expected)
    const onset = expected !== undefined && !removed ? findPurr(samples, expected) : undefined
    r.cueHeard = removed || onset !== undefined
    const speech = await d.hasSpeech(onset === undefined ? samples : outsidePurr(samples, onset), r.abort.signal)
    if (!speech || r.abort.signal.aborted) return ''
    if (onset !== undefined) duckPurr(samples, onset)
    return d.read(samples, r.abort.signal)
  }
  const listening = (r: Run): DictationView => ({ state: 'listening', ...(r.words === undefined ? {} : { words: r.words, held: r.held, ...(r.paused ? { paused: true } : {}) }), ...(r.endsAt === undefined ? {} : { endsAt: r.endsAt }) })
  /**
   * The newest audio read quickly for the pill: 15 s at most, from a quiet moment, so a long take costs no more than a
   * short one. The server reads one thing at a time, so a reading on its way when the person stops is given up.
   */
  const readLive = (r: Run) => {
    r.reading = true
    r.quickFrom = r.length + LIVE_EVERY
    const max = PARAKEET_MAX_PASS_S * 16000 * 2
    const tail = new Float32Array(Math.min(r.length, max))
    for (let i = r.chunks.length - 1, at = tail.length; at > 0; i--) {
      const chunk = r.chunks[i].subarray(Math.max(0, r.chunks[i].length - at))
      tail.set(chunk, at -= chunk.length)
    }
    const from = Date.now(), upTo = r.length
    d.quick!(parakeetPasses(tail).at(-1)!.samples, r.quick.signal).then((text) => {
      // read clean like the final words, so a filler never shows on the pill only to vanish from what is typed
      const words = cleanSpoken(text.replace(/\s+/g, ' ').trim(), d.english?.())
      if (run !== r || r.finishing || r.quick.signal.aborted) return
      r.readTo = upTo
      const paused = wordsPaused(r.length, r.spokeAt, r.readTo)
      // the same words written differently are not news: the ones on the pill stay as they are
      const fresh = !!words && !sameWords(r.words!, words)
      if (!fresh && paused === r.paused) return
      if (fresh) { r.held = heldWords(r.words!, words); r.words = words }
      r.paused = paused
      if (r.words) d.send(listening(r))
    }, () => { /* the pill stays as it is */ }).finally(() => {
      const ms = Date.now() - from
      r.reading = false
      r.quickReads++; r.quickSlowest = Math.max(r.quickSlowest, ms)
      if (ms > SLOW_LIVE_MS) r.quickFrom = r.length + LIVE_EVERY
    })
  }
  const end = (r: Run) => {
    r.abort.abort(); r.quick.abort()
    // a finishing one stopped the microphone already
    if (!r.finishing) d.stopListening()
    if (run === r) {
      run = undefined
      if (!olderTakes.size) d.active?.(false)
    }
    // the keys of the press that ended it may still be down: their release no longer comes (its signal is aborted)
    holding = false
  }
  const keep = (text: string, ms: number) => { try { d.save(text, ms) } catch { console.warn('DICTATION history-write-failed') } }
  const note = (problem: DictationProblem) => {
    d.send({ state: 'error', problem })
    clearTimeout(noteTimer)
    noteTimer = setTimeout(() => { if (!run) d.hide() }, 8500)
  }

  const finish = (r: Run) => deliver(r).finally(() => {
    if (olderTakes.delete(r) && !run && !olderTakes.size) d.active?.(false)
  })
  const deliver = async (r: Run) => {
    d.stopListening()
    r.finishing = true
    r.quick.abort()
    d.doneSound()
    const ms = Math.round(r.length / 16)
    if (r.length < TOO_SHORT) { end(r); d.hide(); return }
    d.send({ state: 'finishing' })
    let text: string
    const readFrom = Date.now()
    try { text = applyDictionary(cleanSpoken((await read(r)).trim(), d.english?.()), d.dictionary?.() ?? [], text => spellWords(text, d.words())) } catch (error) {
      if (run !== r) return
      const problem = error instanceof MissingDictationModel ? 'model' : 'read'
      console.warn(problem === 'model' ? 'DICTATION model-missing' : 'DICTATION read-failed')
      end(r); note(problem); return
    }
    const replaced = run !== r
    // Nothing tells the app the field a replaced take started in but its start cue, muted in a password field: not
    // heard, it may have started in one, so none of it is kept.
    const keepable = !replaced || r.cueHeard
    if (replaced) {
      // Cancelled, or the next take started while this one was read. Typed only if it came quickly and ahead of any
      // newer words; otherwise kept in Recent, so nothing lands after the person has moved on and nothing is lost.
      if (r.abort.signal.aborted || !text) return
      if (Date.now() - r.replacedAt! > QUICK_MS || typedAt >= r.replacedAt!) { if (keepable) keep(text, ms); return }
    } else if (!text) { end(r); d.hide(); return }
    typedAt = Date.now()
    const deliverFrom = Date.now()
    const typed = await d.type(text, r.abort.signal, () => {
      if (run !== r) return
      // The target can paint the words before the native paste helper returns.
      d.send({ state: 'pasting' })
    }).catch(() => 'failed' as const)
    const deliveredIn = Date.now() - deliverFrom
    // The words are in: the pill goes at once, and the rest (Recent, the log, model work, the helper
    // putting the old clipboard back) follows unseen. A replaced take leaves the pill, the microphone and the sounds
    // to the one listening now.
    if (run === r) {
      if (typed === 'failed') { end(r); note('clipboard') }
      else {
        d.hide()
        end(r)
      }
    }
    // kept after delivery, so words meant for a password field are never in history; kept when delivery failed, so
    // they can be copied again from there
    if (typed !== 'secure' && keepable) keep(text, ms)
    // where a slow dictation's time went (a summary being written alongside made it lag, 12-07): numbers only
    console.info(`DICTATION took ${ms} ms of audio: read ${deliverFrom - readFrom} ms, delivered in ${deliveredIn} ms (${typed})`
      + (r.quickReads ? `, ${r.quickReads} quick readings for the pill (slowest ${r.quickSlowest} ms)` : ''))
  }

  const cancel = () => {
    if (run) end(run)
    holding = false
    clearTimeout(noteTimer)
    d.hide()
  }
  return {
    cancel,
    /**
     * The shortcut went down: start, or finish the one going (the keys repeat while held: those presses don't count until
     * release). One still being read goes on reading while the next starts: see finish for where its words go.
     */
    press() {
      if (holding) return
      if (run && !run.finishing) {
        const r = run
        holding = true
        void finish(r)
        return r.abort.signal
      }
      if (d.canStart?.() === false) return
      if (run) { run.replacedAt = Date.now(); olderTakes.add(run) }
      holding = true
      pressedAt = Date.now()
      clearTimeout(noteTimer)
      const r: Run = { chunks: [], length: 0, floor: [], speech: silentSpeech, abort: new AbortController(), escapeAt: 0, finishing: false,
        words: d.quick && d.live?.() ? '' : undefined, held: 0, ready: false, spokeAt: 0, readTo: 0, paused: false, voiceAt: 0, voiced: 0, quickFrom: LIVE_EVERY, quick: new AbortController(), reading: false, quickReads: 0, quickSlowest: 0 }
      run = r
      d.show()
      d.listen(r.abort.signal)
      d.active?.(true)
      // the speech model loads while the person talks (it took 14 s cold, 12-08); the pill shows it's loading meanwhile
      const warming = d.warm?.()
      r.ready = !warming
      d.send(warming ? { state: 'loading' } : listening(r))
      warming?.then(() => { if (run === r && !r.finishing) { r.ready = true; d.send(listening(r)) } }, () => { /* the read says what went wrong */ })
      return r.abort.signal
    },
    /** the shortcut's keys came up: after a hold, that's the end of the dictation */
    release() {
      holding = false
      if (run && !run.finishing && Date.now() - pressedAt >= HOLD_MS) void finish(run)
    },
    /**
     * The helper can start before or after the mic. The meter stays flat while its sound plays (the pill shows the bars
     * then); removable (the Mac), the read also takes that sound out of this capture.
     */
    startCueRequested(at: number, signal: AbortSignal, removable = true) {
      if (run?.abort.signal !== signal || signal.aborted) return
      run.cueAt = at
      if (removable) run.startCueRequestedAt = at
    },
    /** Time of the first sample in this 16 kHz mono microphone packet, in epoch milliseconds. */
    audio(samples: Float32Array, startedAt = performance.timeOrigin + performance.now() - samples.length / 16) {
      if (!run || run.finishing || !samples.length) return
      run.firstSampleAt ??= startedAt
      run.chunks.push(samples)
      run.length += samples.length
      // a tap that's never finished ends by itself, as a hold does: the mic doesn't stay open for good. The pill counts
      // down the last 30 s (while the speech model loads it says so, and gets the countdown with its first listening view).
      const left = MAX_SAMPLES - run.length
      if (left <= 0) { void finish(run); return }
      if (left <= MAX_WARN && run.endsAt === undefined) { run.endsAt = Date.now() + left / 16; if (run.ready) d.send(listening(run)) }
      // Yogurt's own start sound reaches the mic: the meter shouldn't jump for it as if the person spoke. The read
      // removes it from the audio; the meter just stays flat for as long as it plays.
      const cue = run.cueAt
      const end = startedAt + samples.length / 16
      const levels = { me: cue !== undefined && end > cue && startedAt < cue + startCueMs() ? 0 : pcmLevel(samples), them: 0 }
      run.speech = speechSample(run.speech, levels, performance.timeOrigin + performance.now(), micFloor(run.floor, levels))
      d.level({ ...levels, speech: run.speech })
      // the pill's dots rest in a pause and come back as the person goes on
      run.voiced = run.speech.speaking ? run.voiced + samples.length : 0
      if (run.speech.speaking) run.voiceAt = run.length
      if (run.voiced >= SPOKE_FOR) run.spokeAt = run.length
      const paused = wordsPaused(run.length, run.spokeAt, run.readTo)
      if (paused !== run.paused) { run.paused = paused; if (run.words) d.send(listening(run)) }
      // nothing said since the last reading: reading the same audio again could only write the same words differently
      const unread = !run.words || run.readTo < run.voiceAt + LIVE_TRAIL
      if (run.words !== undefined && run.ready && !run.reading && run.length >= run.quickFrom && unread) readLive(run)
    },
    escape() {
      const r = run
      if (!r || r.finishing) return
      const now = Date.now()
      if (now - r.escapeAt < ESCAPE_TWICE_MS) { cancel(); return }
      r.escapeAt = now
    },
    /** the microphone couldn't be opened: this dictation ends and the pill says so */
    fail(problem: DictationProblem) { if (!run || run.finishing) return; end(run); note(problem) },
    active: () => !!run,
    /** the microphone is open: the next press finishes this one (one being read is not: the next press starts another) */
    listening: () => !!run && !run.finishing,
  }
}
