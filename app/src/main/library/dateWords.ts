import { LANGUAGES, PHRASES, type DateLanguage } from './dateLanguages'

/**
 * Puts the date phrases of a question in another language into English ("la semana pasada" to "last week"), so the
 * English rules read them and the ranges are the same in every language. An English question comes back as it was.
 */

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const UNITS = ['minutes', 'hours', 'days', 'weeks']
const ENGLISH_DATES = new Set([...MONTHS, ...WEEKDAYS].map((w) => w.toLowerCase()))

const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
const ENGLISH_TELLS = new Set('the what did and about with who how from this that were have our my when which why does said they you it for tell show give summarize summarise'.split(' '))

/** a table's pattern as a regular expression's source: accents may be missing (or spelled out: "ae"), any white space */
const loose = (source: string) => source.normalize('NFC')
  .replace(/[äöü]/g, (c) => `(?:${c}|${plain(c)}e?)`)
  .replace(/ß/g, '(?:ß|ss)')
  .replace(/[à-ãç-ïñ-õù-û]/g, (c) => `(?:${c}|${plain(c)})`)
  .replace(/'/g, "['’]")
  .replace(/ \?/g, '\\s*')
  .replace(/ /g, '\\s+')
const whole = (words: string) => new RegExp(`^(?:${loose(words)})$`, 'iu')

type Rule = { re: RegExp; english: string; kind?: 'alone' | 'of' | 'on' }
type Compiled = { rules: Rule[]; tells: Set<string>; since: RegExp; every: RegExp; notAlone: RegExp; alsoNames: RegExp; words: Record<'month' | 'weekday' | 'n' | 'unit', RegExp[]> }

function compile(l: DateLanguage): Compiled {
  const months = l.months.join('|')
  const rule = (english: string, source: string, kind?: Rule['kind']): Rule => {
    // short names only beside a number
    const month = /\{(?:day|year)\}/.test(english) ? `${months}|(?:${l.shortMonths.join('|')})\\.?` : months
    const words: Record<string, string> = {
      month, month2: month, weekday: l.weekdays.join('|'), weekday2: l.weekdays.join('|'),
      day: '0?[1-9]|[12]\\d|3[01]', day2: '0?[1-9]|[12]\\d|3[01]', year: '(?:19|20)\\d\\d',
      n: `\\d{1,3}|${l.numbers.join('|')}`, unit: l.units.join('|'),
    }
    const filled = source.replaceAll('{anymonth}', `(?:${months})`).replaceAll('{part}', `(?:${l.part})?`)
      .replace(/\{(month2?|weekday2?|day2?|year|n|unit)\}/g, (_, name: string) => `(?<${name}>${words[name]})`)
    return { re: new RegExp(`(?<![\\p{L}\\p{N}])(?:${loose(filled)})(?![\\p{L}\\p{N}])`, 'giu'), english, kind }
  }
  const kinds: Record<string, Rule['kind']> = { 'of {month}': 'of', 'on {weekday}': 'on' }
  return {
    rules: [
      ...PHRASES.flatMap((p) => l.phrases[p].map((source) => rule(p, source, kinds[p]))),
      rule('{month}', '{month}', 'alone'), rule('on {weekday}', '{weekday}{part}', 'alone'),
    ],
    tells: new Set(plain(l.tells).split(' ')),
    since: new RegExp(`(?<![\\p{L}\\p{N}])(?:${loose(l.since)})\\s+$`, 'iu'),
    every: new RegExp(`(?<![\\p{L}\\p{N}])(?:${loose(l.every)})\\s+$`, 'iu'),
    notAlone: whole(l.notAlone), alsoNames: whole(l.alsoNames),
    words: { month: l.months.map((m, i) => whole(`${m}|(?:${l.shortMonths[i]})\\.?`)), weekday: l.weekdays.map(whole), n: l.numbers.map(whole), unit: l.units.map(whole) },
  }
}

let languages: Compiled[] | undefined
type Found = { start: number; end: number; text: string; english: string }

function find(question: string, l: Compiled, isName: (word: string) => boolean): Found[] {
  const found: Found[] = []
  for (const { re, english, kind } of l.rules) {
    for (const m of question.matchAll(re)) {
      let start = m.index
      const end = start + m[0].length
      if (found.some((f) => start < f.end && end > f.start)) continue
      const g = m.groups ?? {}, before = question.slice(0, start)
      const word = g.month ?? g.weekday ?? m[0]
      // written like a name: Julio, not julio or JULIO
      const named = /^\p{Lu}\p{Ll}/u.test(word)
      if (kind === 'alone' && (l.notAlone.test(word) || (named && l.alsoNames.test(word)))) continue
      if (kind === 'of' && named && (l.notAlone.test(word) || l.alsoNames.test(word))) continue
      if ((kind === 'alone' || kind === 'on') && g.weekday && l.every.test(before)) continue
      // someone in the meetings is called that (Anna Freitag, Chris Hoy)
      if (named && (kind === 'alone' || kind === 'of' || word === m[0]) && isName(word)) continue

      const index = (list: RegExp[], w: string) => list.findIndex((r) => r.test(w))
      let text = english.replace(/\{(\w+?)(2?)\}/g, (_, name: string, second: string) => {
        // "primero de mayo" has no number
        const w = g[name + second] ?? '1'
        if (name === 'month') return MONTHS[index(l.words.month, w)]
        if (name === 'weekday') return WEEKDAYS[index(l.words.weekday, w)]
        if (name === 'unit') return UNITS[index(l.words.unit, w)]
        return name === 'n' && !/^\d/.test(w) ? String(index(l.words.n, w) + 1) : w
      })
      const since = /^(?:from|since|the last) /.test(text) ? null : l.since.exec(before)
      if (since && !found.some((f) => since.index < f.end && start > f.start)) {
        start = since.index
        text = `since ${text.replace(/^(?:in|of|on) (?!\d)/, '')}`
      }
      found.push({ start, end, text: question.slice(start, end), english: text })
    }
  }
  return found.sort((a, b) => a.start - b.start)
}

/** names: everyone known from the meetings, whose names are not dates */
export function englishDates(question: string, names: string[] = []): string {
  const q = question.normalize('NFC')
  const wordsOf = (s: string) => plain(s).match(/\p{L}+/gu) ?? []
  const words = wordsOf(q)
  const tells = (set: Set<string>) => words.filter((w) => set.has(w)).length
  const isName = (word: string) => { const w = plain(word); return names.some((n) => plain(n).split(/\s+/).includes(w)) }

  const english = tells(ENGLISH_TELLS)
  let best: { score: number; found: Found[] } | undefined
  for (const l of languages ??= Object.values(LANGUAGES).map(compile)) {
    const told = tells(l.tells)
    // "Summarize El Domingo project" is English
    if (english && english >= told) continue
    let found = find(q, l, isName)
    // Nothing else says it is this language: a single word may be a name or a title ("Freitag contract"), and
    // "12 September" is English too.
    if (!told) found = found.filter((f) => (f.text.trim().includes(' ') || wordsOf(f.text).length === words.length) && !wordsOf(f.text).some((w) => ENGLISH_DATES.has(w)))
    if (!found.length) continue
    const score = told + found.reduce((n, f) => n + wordsOf(f.text).length, 0)
    if (!best || score > best.score) best = { score, found }
  }
  if (!best) return question

  let out = '', at = 0
  for (const f of best.found) { out += q.slice(at, f.start) + f.english; at = f.end }
  return out + q.slice(at)
}
