import { cleanJargon, MAX_TERM, MAX_TERMS } from './jargon'

export type DictionaryEntry = { word: string; heardAs: string[] }
export type DictionaryProblem = 'invalid' | 'duplicate' | 'full'
export const MAX_HEARD_AS = 10
export const dictionaryText = (text: string) => text.normalize('NFC').replace(/\s+/g, ' ').trim()
const key = (text: string) => dictionaryText(text).toLowerCase()

export const dictionaryTerms = (text: string) => text.split(/[,\r\n،，]/).map(dictionaryText).filter(Boolean)

/** Keep the first spelling of each new word. The complete list still goes through dictionaryError before saving. */
export function addDictionaryWords(entries: DictionaryEntry[], text: string): DictionaryEntry[] | DictionaryProblem {
  const words = dictionaryTerms(text)
  if (!words.length) return 'invalid'
  const used = new Set(entries.flatMap(entry => [entry.word, ...entry.heardAs]).map(key))
  const next = [...entries]
  for (const word of words) {
    if (word.length > MAX_TERM) return 'invalid'
    const id = key(word)
    if (used.has(id)) continue
    if (next.length >= MAX_TERMS) return 'full'
    used.add(id)
    next.push({ word, heardAs: [] })
  }
  return next.length === entries.length ? 'duplicate' : next
}

/** One visible row is one spelling. Keep its siblings together and validate the whole result before saving. */
export function changeDictionaryReplacement(entries: DictionaryEntry[], replacement: DictionaryEntry | null, original?: { word: string; heardAs: string }) {
  const next = [...entries]
  const target = replacement && entries.find(entry => entry.heardAs.length && key(entry.word) === key(replacement.word))

  if (original) {
    const index = next.findIndex(entry => entry.word === original.word)
    const source = next[index]
    if (!source?.heardAs.includes(original.heardAs)) return undefined
    // Keep the row in place when editing a standalone replacement or just correcting a spelling.
    if (replacement && source.heardAs.length === 1 && (!target || target === source)) {
      next[index] = replacement
      return next
    }
    if (replacement && target === source) {
      const heardAs = source.heardAs.flatMap(text => text === original.heardAs ? replacement.heardAs : [text])
      next[index] = { ...source, heardAs }
      return next
    }
    const heardAs = source.heardAs.filter(text => text !== original.heardAs)
    if (heardAs.length) next[index] = { ...source, heardAs }
    else next.splice(index, 1)
  }
  if (replacement) {
    if (target) next[next.indexOf(target)] = { ...target, heardAs: [...target.heardAs, ...replacement.heardAs] }
    else next.push(replacement)
  }
  return next
}

/** Custom words keep their existing storage and API; aliases belong to the words still in that list. */
export function dictionaryOf(words: unknown, aliases: unknown): DictionaryEntry[] {
  const entries = cleanJargon(words).map(word => ({ word, heardAs: [] as string[] }))
  if (!Array.isArray(aliases)) return entries
  const byWord = new Map<string, DictionaryEntry>()
  for (const entry of entries) {
    const id = key(entry.word)
    if (!byWord.has(id)) byWord.set(id, entry)
  }
  const used = new Set(byWord.keys())
  for (const alias of aliases) {
    if (!alias || typeof alias.from !== 'string' || typeof alias.to !== 'string') continue
    const entry = byWord.get(key(alias.to))
    const from = dictionaryText(alias.from)
    if (!entry || !from || from.length > MAX_TERM || used.has(key(from)) || entry.heardAs.length >= MAX_HEARD_AS) continue
    entry.heardAs.push(from); used.add(key(from))
  }
  return entries
}

/** Reject the whole edit rather than silently dropping or truncating a person's spellings. */
export function dictionaryError(value: unknown): DictionaryProblem | undefined {
  if (!Array.isArray(value)) return 'invalid'
  if (value.length > MAX_TERMS) return 'full'
  const used = new Set<string>()
  for (const entry of value) {
    if (!entry || typeof entry.word !== 'string' || !Array.isArray(entry.heardAs)) return 'invalid'
    if (entry.heardAs.length > MAX_HEARD_AS) return 'full'
    for (const text of [entry.word, ...entry.heardAs]) {
      if (typeof text !== 'string' || !dictionaryText(text) || dictionaryText(text).length > MAX_TERM || /[\p{Cc}\p{Cf}]/u.test(text.replace(/\s/g, ''))) return 'invalid'
      if (used.has(key(text))) return 'duplicate'
      used.add(key(text))
    }
  }
}

/** Explicit spellings win over fuzzy correction and are never fed back into another replacement. */
export function applyDictionary(text: string, entries: DictionaryEntry[], spell: (text: string) => string = text => text): string {
  let terms = entries.flatMap(entry => entry.heardAs.map(from => ({ from, to: entry.word })))
  if (!terms.length) return spell(text)
  // Protect the desired spellings too, so a second entry cannot change an explicit result.
  terms.push(...entries.filter(entry => entry.heardAs.length).map(entry => ({ from: entry.word, to: entry.word })))
  const source = text.normalize('NFC')
  // A recording line rarely contains more than a few of the thousands of possible spellings.
  // Discard impossible ones before compiling. The expression still decides case and word boundaries.
  if (terms.length > 100) {
    const fold = (s: string) => s.toLowerCase().toUpperCase()
    const line = fold(source.replace(/\s+/g, ' '))
    terms = terms.filter(term => line.includes(fold(term.from)))
    if (!terms.length) return spell(source)
  }
  terms.sort((a, b) => b.from.length - a.from.length)
  const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+')
  const pattern = new RegExp(`(?<![\\p{L}\\p{M}\\p{N}_@/])(?:${terms.map(term => `(${escape(term.from)})`).join('|')})(?![\\p{L}\\p{M}\\p{N}_@/])`, 'giu')
  let end = 0, result = ''
  for (const match of source.matchAll(pattern)) {
    const at = match.index, next = at + match[0].length
    if (/[\p{L}\p{N}]\.$/u.test(source.slice(0, at)) || /^\.[\p{L}\p{N}]/u.test(source.slice(next))) continue
    const term = terms[match.slice(1).findIndex(value => value !== undefined)]
    result += spell(source.slice(end, at)) + term.to
    end = next
  }
  return result + spell(source.slice(end))
}
