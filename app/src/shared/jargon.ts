/** Personal jargon: names, products and acronyms the person wants spelled right in every meeting (Settings → Language) */

/** long enough for a product name with a word or two after it */
export const MAX_TERM = 50
/** whisper reads only a few of them; the notes get all, so the list stays a size the notes can carry */
export const MAX_TERMS = 100

const clean = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, MAX_TERM).trim()

/** the list with one more term, or the same list: blank, already there (whatever its case) or full */
export function addTerm(list: string[], term: string): string[] {
  const t = clean(term)
  if (!t || list.length >= MAX_TERMS || list.some((x) => x.toLowerCase() === t.toLowerCase())) return list
  return [...list, t]
}

/** what was saved or sent, made safe: strings only, each once, at most MAX_TERMS */
export function cleanJargon(v: unknown): string[] {
  if (!Array.isArray(v)) return []
  return v.reduce<string[]>((list, x) => (typeof x === 'string' ? addTerm(list, x) : list), [])
}

/** at most this many ways to hear one word wrong */
export const MAX_HEARD = 10

/**
 * What a custom word is heard as, the same wrong way each time: a name the speech model hears as a more familiar
 * word ("jimena" for Ximena), too far off for the spelling fixes to find. By the word as spelled in the list.
 */
export type HeardAs = Record<string, string[]>

/** "Ximena = jimena, himena": the word, and what it is heard as. Without "=" it is just the word */
export function splitTerm(text: string): { term: string; heard: string[] } {
  const at = text.indexOf('=')
  if (at < 0) return { term: clean(text), heard: [] }
  return { term: clean(text.slice(0, at)), heard: text.slice(at + 1).split(',').map(clean).filter(Boolean) }
}

/** what was saved or sent, made safe: only words still in the list, spelled as there; each heard text once, never the word itself */
export function cleanHeardAs(v: unknown, words: string[]): HeardAs {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {}
  const out = new Map<string, string[]>()
  for (const [key, list] of Object.entries(v)) {
    const word = words.find((w) => w.toLowerCase() === key.toLowerCase())
    if (!word || out.has(word) || !Array.isArray(list)) continue
    const heard = list.reduce<string[]>((xs, x) => (typeof x === 'string' && clean(x).toLowerCase() !== word.toLowerCase() ? addTerm(xs, x) : xs), [])
    if (heard.length) out.set(word, heard.slice(0, MAX_HEARD))
  }
  return Object.fromEntries(out)
}

/**
 * The list with what was typed added: "Ximena" adds the word; "Ximena = jimena, himena" adds it too (or finds it
 * already there) and what it is heard as. The same list and heardAs when nothing changes.
 */
export function addEntry(list: string[], heardAs: HeardAs, text: string): { list: string[]; heardAs: HeardAs } {
  const { term, heard } = splitTerm(text)
  const next = addTerm(list, term)
  const word = next.find((x) => x.toLowerCase() === term.toLowerCase())
  if (!word || !heard.length) return { list: next, heardAs }
  const more = cleanHeardAs({ ...heardAs, [word]: [...(heardAs[word] ?? []), ...heard] }, next)
  return { list: next, heardAs: JSON.stringify(more) === JSON.stringify(heardAs) ? heardAs : more }
}

const escape = (c: string) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const key = (s: string) => s.toLowerCase().split(/[\s-]+/).join(' ')

/**
 * Each heard text, as whole words in any case (spaces and hyphens alike), put back as the word it stands for.
 * One pass, longest first, so a word just put in is never changed again.
 */
export function replaceHeard(text: string, heardAs: HeardAs): string {
  const by = new Map<string, string>()
  for (const [word, heard] of Object.entries(heardAs)) for (const h of heard) if (!by.has(key(h))) by.set(key(h), word)
  if (!by.size) return text
  const alternatives = [...by.keys()].sort((a, b) => b.length - a.length).map((h) => h.split(' ').map(escape).join('[\\s-]+'))
  const re = new RegExp(`(?<![\\p{L}\\p{N}])(?:${alternatives.join('|')})(?![\\p{L}\\p{N}])`, 'giu')
  return text.replace(re, (m) => {
    const word = by.get(key(m))
    if (!word) return m
    // a word typed all in lowercase keeps the capital a sentence gave it
    return /^\p{Lu}/u.test(m) && word === word.toLowerCase() ? word[0].toUpperCase() + word.slice(1) : word
  })
}
