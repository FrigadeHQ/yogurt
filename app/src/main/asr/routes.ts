import { languageCode } from './appleSpeech'
import { PARAKEET_LANGUAGES, parakeetCovers } from './parakeet'

export type Engine = 'tinyasr' | 'cohere' | 'parakeet' | 'whisper'

const COHERE_PARAKEET: readonly Engine[] = ['cohere', 'parakeet', 'whisper']
const COHERE: readonly Engine[] = ['cohere', 'whisper']
const PARAKEET: readonly Engine[] = ['parakeet', 'whisper']

/**
 * Who reads each language, best first: the first one that is there reads it. Whisper reads every language, so it ends
 * each list, and a language that is not here is whisper's alone.
 * - Cohere Transcribe 2 Nano where it covers the language: it is told the language, so it never drifts into another
 *   (Parakeet v3 can't be told, and on unclear Spanish wrote English lines).
 * - English to Cohere too: on 200 FLEURS English clips it got 6.2% of words wrong, Parakeet as Yogurt runs it 7.0%.
 * - Parakeet TDT v3 for the European languages only it covers.
 */
export const ROUTES: Readonly<Record<string, readonly Engine[]>> = {
  es: COHERE_PARAKEET, nl: COHERE_PARAKEET, de: COHERE_PARAKEET, fr: COHERE_PARAKEET, it: COHERE_PARAKEET,
  pt: COHERE_PARAKEET, pl: COHERE_PARAKEET, el: COHERE_PARAKEET, en: COHERE_PARAKEET,
  ja: COHERE, ko: COHERE, zh: COHERE, ar: COHERE, vi: COHERE,
  bg: PARAKEET, hr: PARAKEET, cs: PARAKEET, da: PARAKEET, et: PARAKEET, fi: PARAKEET, hu: PARAKEET,
  lv: PARAKEET, lt: PARAKEET, mt: PARAKEET, ro: PARAKEET, sk: PARAKEET, sl: PARAKEET, sv: PARAKEET, ru: PARAKEET, uk: PARAKEET,
}

/** the languages Cohere reads first */
export const COHERE_LANGUAGES = Object.keys(ROUTES).filter((l) => ROUTES[l][0] === 'cohere')

/** whisper's names for languages neither appleSpeech.ts nor parakeet.ts names, which TinyASR reads */
const MORE_NAMES: Readonly<Record<string, string>> = {
  afrikaans: 'af', albanian: 'sq', amharic: 'am', armenian: 'hy', assamese: 'as', azerbaijani: 'az', bashkir: 'ba', belarusian: 'be',
  bengali: 'bn', bosnian: 'bs', georgian: 'ka', gujarati: 'gu', icelandic: 'is', kannada: 'kn', kazakh: 'kk', khmer: 'km', lao: 'lo',
  macedonian: 'mk', malayalam: 'ml', marathi: 'mr', mongolian: 'mn', myanmar: 'my', nynorsk: 'nn', persian: 'fa', punjabi: 'pa',
  serbian: 'sr', sinhala: 'si', tajik: 'tg', tamil: 'ta', tatar: 'tt', telugu: 'te', turkmen: 'tk', urdu: 'ur', uzbek: 'uz',
}

/** a code ("es"), a locale ("pt-BR") or whisper's name for a language ("spanish") as its code; null when not known */
export function codeOf(language: string | null | undefined): string | null {
  const l = language?.trim().toLowerCase()
  if (!l) return null
  return languageCode(l) ?? Object.keys(PARAKEET_LANGUAGES).find((k) => PARAKEET_LANGUAGES[k] === l) ?? MORE_NAMES[l] ?? (/^[a-z]{2}[-_]/.test(l) ? l.slice(0, 2) : null)
}

/** Does Cohere read this language first (once it is there)? */
export const cohereFirst = (language: string | null | undefined): boolean => COHERE_LANGUAGES.includes(codeOf(language) ?? '')

/**
 * Who reads a track: the first reader in the language's row of ROUTES that is there. `why` goes in the log.
 * skip: a reader set aside for this chunk (Cohere looped on it, or failed).
 */
export function engineFor(o: {
  /** Parakeet is downloaded, checked and allowed here */ parakeet: boolean
  /** Cohere is downloaded and has not failed on this track */ cohere?: boolean
  /** picked or heard; none: not known yet */ language?: string | null
  /** TinyASR has this language (Settings → Beta → Lightweight transcription) and has not failed on this track: it goes before the table */ tinyasr?: boolean
  /** Parakeet wrote gibberish on this track */ fellBack?: boolean
  skip?: Engine
}): { engine: Engine; why: string } {
  if (!o.language) return { engine: 'whisper', why: 'the language is not known yet' }
  if (o.tinyasr && o.skip !== 'tinyasr') return { engine: 'tinyasr', why: `lightweight transcription is on, and TinyASR knows ${o.language}` }
  const there: Record<Engine, boolean> = { tinyasr: false, cohere: !!o.cohere, parakeet: o.parakeet && !o.fellBack, whisper: true }
  const engine = (ROUTES[codeOf(o.language) ?? ''] ?? ['whisper']).find((e) => there[e] && e !== o.skip) ?? 'whisper'
  if (engine === 'cohere') return { engine, why: `Cohere knows ${o.language}` }
  if (engine === 'parakeet') return { engine, why: `Parakeet knows ${o.language}` }
  if (!parakeetCovers(o.language)) return { engine, why: `Parakeet does not know ${o.language}` }
  return { engine, why: !o.parakeet ? 'Parakeet is not in use here' : 'Parakeet could not read this track' }
}
