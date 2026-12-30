import type { HeardSegment } from './parakeet'
import { unspaced } from '../../shared/said'

/** TinyASR's files in the models folder's tinyasr/, which tinyasr-server is given; the models lie beside them */
export const TINYASR_ENGINE = 'tinyasr-relaxed.wasm'
export const TINYASR_VAD = 'silero_vad.onnx.gz'

/** TinyASR's own code for a language, where it is not whisper's */
const CODES: Readonly<Record<string, string>> = { nn: 'no-Nynorsk' }
export const tinyasrCode = (code: string): string => CODES[code] ?? code

/** join: written without a space before it */
export type TinyasrWord = { text: string; start: number; end: number; join?: boolean }

const SENTENCE_END = /[.?!…。！？؟۔।]["'”’)\]」』”）】》]*$/

/**
 * TinyASR's words as lines, one a sentence, in the shape whisper's segments have. Where a recording stops mid-sentence
 * it ends the last word with "..." (more is coming): that is a note to the caller, not something said, so it goes.
 */
export function tinyasrSegments(words: TinyasrWord[]): HeardSegment[] {
  const out: HeardSegment[] = []
  let open: HeardSegment | undefined
  words.forEach((w, i) => {
    // Japanese now and then gets a second, Latin full stop after its own
    let text = w.text.replace(/([。！？])\.+$/, '$1')
    if (i === words.length - 1) text = text.replace(/(?:\.{3}|…)$/, '')
    if (!text.trim()) return
    const word = { word: (w.join ? '' : ' ') + text, start: w.start, end: w.end }
    if (!open) { open = { start: w.start, end: w.end, text: '', words: [] }; out.push(open) }
    open.text += word.word
    open.end = Math.max(open.end, w.end)
    open.words!.push(word)
    // a mark inside a word ("3.5" in two pieces) ends nothing: the next piece is joined on, unless it needs no space
    const next = words[i + 1]
    if (SENTENCE_END.test(text) && (!next?.join || unspaced([...text].at(-1)) || unspaced([...next.text][0]))) open = undefined
  })
  return out
}
