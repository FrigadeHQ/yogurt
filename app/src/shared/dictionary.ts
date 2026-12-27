import { cleanJargon, MAX_TERM, MAX_TERMS } from './jargon'

export type DictionaryEntry = { word: string; heardAs: string[] }
export type DictionaryProblem = 'invalid' | 'duplicate' | 'full'
export const MAX_HEARD_AS = 10
export const dictionaryText = (text: string) => text.normalize('NFC').replace(/\s+/g, ' ').trim()
const key = (text: string) => dictionaryText(text).toLowerCase()

/** Custom words keep their existing storage and API; aliases belong to the words still in that list. */
export function dictionaryOf(words: unknown, aliases: unknown): DictionaryEntry[] {
  const entries = cleanJargon(words).map(word => ({ word, heardAs: [] as string[] }))
  const used = new Set(entries.map(entry => key(entry.word)))
  if (!Array.isArray(aliases)) return entries
  for (const alias of aliases) {
    if (!alias || typeof alias.from !== 'string' || typeof alias.to !== 'string') continue
    const entry = entries.find(entry => key(entry.word) === key(alias.to))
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
  const terms = entries.flatMap(entry => entry.heardAs.map(from => ({ from, to: entry.word })))
  if (!terms.length) return spell(text)
  // Protect the desired spellings too, so a second entry cannot change an explicit result.
  terms.push(...entries.filter(entry => entry.heardAs.length).map(entry => ({ from: entry.word, to: entry.word })))
  terms.sort((a, b) => b.from.length - a.from.length)
  const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+')
  const pattern = new RegExp(`(?<![\\p{L}\\p{M}\\p{N}_@/])(?:${terms.map(term => `(${escape(term.from)})`).join('|')})(?![\\p{L}\\p{M}\\p{N}_@/])`, 'giu')
  const source = text.normalize('NFC')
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
