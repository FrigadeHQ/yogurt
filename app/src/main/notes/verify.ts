/**
 * Checks a small model's notes against what it read, with no model call: a bullet with a number, month or weekday the
 * transcript doesn't have is marked, and a next step given to someone it never names loses the name. A small model
 * invents these more than it invents whole points. Words for numbers are read in English only, so numbers and dates are
 * checked only for an English meeting with English notes (checkFigures); names are checked in any language.
 */

const UNITS: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30,
  forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
  first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10, eleventh: 11,
  twelfth: 12, thirteenth: 13, fourteenth: 14, fifteenth: 15, sixteenth: 16, seventeenth: 17, eighteenth: 18, nineteenth: 19,
  twentieth: 20, thirtieth: 30, couple: 2, dozen: 12,
}
const SCALES: Record<string, number> = { hundred: 100, thousand: 1000, grand: 1000, k: 1000, lakh: 1e5, million: 1e6, crore: 1e7, billion: 1e9 }
const SUFFIX: Record<string, number> = { k: 1000, thousand: 1000, lakh: 1e5, m: 1e6, mn: 1e6, million: 1e6, crore: 1e7, b: 1e9, bn: 1e9, billion: 1e9 }
/** digits not stuck to a letter before them (Q3, v2 are names), with what multiplies them: "k", "thousand", "$1M", "4.2M" */
const DIGITS = /([$€£₹]\s?)?(?<![\p{L}\d.])(\d+(?:\.\d+)?)(?:(\s*(?:thousand|million|billion|lakh|crore|bn|mn)|[kKMBmb])(?![\p{L}]))?/giu
/** a lone "m" or "b" is money only beside a currency sign: "15m" is minutes */
const scaleOf = (currency: string | undefined, suffix: string | undefined): number | undefined => {
  const s = suffix?.trim()
  if (!s || ((s === 'm' || s === 'b') && !currency)) return
  return SUFFIX[s.toLowerCase()]
}

const ungroup = (s: string) => s.replace(/(?<=\d),(?=\d{2,3}(?!\d))/g, (c, i: number, all: string) => (/^\d{3}(?!\d)|^\d{2},\d/.test(all.slice(i + 1)) ? '' : c))
const key = (n: number) => String(Math.round(n * 1000) / 1000)

/** every number a source says, in digits or in English words; both "48" and "48,000" for "48 thousand" */
export function sourceNumbers(source: string): Set<string> {
  const text = ungroup(source.toLowerCase())
  const out = new Set<string>()
  // as written: "4.2M" is millions, "15m" minutes
  for (const m of ungroup(source).matchAll(DIGITS)) {
    out.add(key(Number(m[2])))
    const scale = scaleOf(m[1], m[3])
    if (scale) out.add(key(Number(m[2]) * scale))
  }
  const words = text.split(/[^a-z0-9.]+/).map((w) => w.replace(/\.+$/, ''))
  let total = 0, group = 0, inside = false
  const end = () => { if (inside) out.add(key(total + group)); total = 0; group = 0; inside = false }
  for (let i = 0; i < words.length; i++) {
    const w = words[i]
    const digit = /^\d+(\.\d+)?$/.test(w) ? Number(w) : undefined
    if (w in UNITS || digit !== undefined) {
      const n = digit ?? UNITS[w]
      // "twenty five" is one number; "five six" are two
      const joins = inside && ((group % 100 >= 20 && group % 10 === 0 && n < 10) || (group >= 100 && group % 100 === 0 && n < 100) || (group === 0 && total > 0))
      if (inside && !joins) end()
      group += n; inside = true
      out.add(key(n))
    } else if (w in SCALES) {
      const scale = SCALES[w]
      if (!inside) group = 1
      inside = true
      if (scale === 100) group *= 100
      else { total += group * scale; group = 0 }
      out.add(key(total + group))
    } else if (w === 'point' && inside) {
      let frac = ''
      while (words[i + 1] in UNITS && UNITS[words[i + 1]] < 10) frac += UNITS[words[++i]]
      // still inside the number: "two point five million"
      if (frac) { group += Number(`0.${frac}`); out.add(key(total + group)) } else end()
    } else if (w !== 'and' || !inside) end()
  }
  end()
  // "three and a half hours"
  for (let i = 0; i < words.length; i++) {
    if (words[i] !== 'half' || words[i - 1] !== 'a' || words[i - 2] !== 'and') continue
    const n = UNITS[words[i - 3]] ?? Number(words[i - 3])
    if (Number.isFinite(n)) out.add(key(n + 0.5))
  }
  // "forty to fifty thousand", "half a million", "two and a half million": a scale reaches back over the words before it.
  // Generous on purpose: an extra number here only means one line fewer is marked.
  for (let i = 0; i < words.length; i++) {
    const scale = SCALES[words[i].replace(/^\d+(?:\.\d+)?(?=k$)/, '')]
    if (!scale || scale === 100) continue
    const before = words.slice(Math.max(0, i - 5), i)
    const half = before.includes('half') || words.slice(i + 1, i + 4).includes('half')
    const near = before.flatMap((w) => (w in UNITS ? [UNITS[w]] : /^\d+(\.\d+)?$/.test(w) ? [Number(w)] : []))
    for (const n of near) { out.add(key(n * scale)); if (half) out.add(key((n + 0.5) * scale)) }
    if (half) { out.add(key(0.5 * scale)); out.add(key(1.5 * scale)) }
  }
  return out
}

/** the numbers written in digits in a note line, scaled ("48k" is 48000) */
export function noteNumbers(line: string): string[] {
  // "3:00" says 3
  const text = ungroup(line).replace(/(\d):00(?!\d)/g, '$1')
  return [...text.matchAll(DIGITS)].map((m) => key(Number(m[2]) * (scaleOf(m[1], m[3]) ?? 1)))
}

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']
const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']

/** months and weekdays a line names. "may" and "march" are words too: months only beside a day or after in/by/on */
function noteDates(line: string): string[] {
  const out: string[] = []
  for (const d of [...MONTHS, ...DAYS]) {
    const name = d[0].toUpperCase() + d.slice(1)
    const re = d === 'may' || d === 'march'
      ? new RegExp(`\\b${name}\\s+\\d|\\d(?:st|nd|rd|th)?\\s+(?:of\\s+)?${name}\\b|\\b(?:in|by|on|until|before|after)\\s+${name}\\b`)
      : new RegExp(`\\b${name}\\b`)
    if (re.test(line)) out.push(d)
  }
  return out
}

/** owners that name no one in particular */
const NOBODY = /^(?:you|them|team|the team|everyone|all|someone|audio|speaker \d+)$/i
const OWNER_LINE = /^(\s*[-*]\s+)\*\*([^*\n]+?):\*\*\s*/
/** written without spaces between words, so a name is looked for anywhere in the text */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Hangul}]/u
/** "José" and "Jose" are one name */
const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
/** what marks a line whose figure the transcript doesn't have. Only English notes are checked, so it is English too */
export const UNHEARD = '_(check the transcript)_'

export type Source = { text: string; people: string[] }

/**
 * md with what the source doesn't support marked, not removed: a figure can be said in more ways than can be read here
 * ("half past three", "a quarter"), so deleting would lose true points. A next step's owner never named is removed.
 */
export function verifyNotes(md: string, source: Source, checkFigures: boolean): { md: string; marked: number; unnamed: number } {
  const haystack = fold(`${source.text}\n${source.people.join('\n')}`)
  const known = new Set(haystack.split(/[^\p{L}\p{N}]+/u))
  const numbers = sourceNumbers(source.text)
  const supported = (line: string) => noteNumbers(line).every((n) => numbers.has(n))
    && noteDates(line).every((d) => known.has(d) || known.has(d.slice(0, 3)))
  let marked = 0, unnamed = 0, steps = false
  const lines = md.split('\n').map((line) => {
    const heading = /^#{1,6}\s+(.*)$/.exec(line)?.[1]
    if (heading !== undefined) { steps = /^next steps?\b/i.test(heading); return line }
    if (!/^\s*[-*]\s/.test(line)) return line
    const owner = steps ? OWNER_LINE.exec(line) : null
    if (owner) {
      const name = owner[2].trim()
      const words = fold(name).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1 && w !== 'the' && w !== 'and')
      if (!NOBODY.test(name) && words.length && !words.some((w) => (UNSPACED.test(w) ? haystack.includes(w) : known.has(w)))) {
        unnamed++
        line = owner[1] + line.slice(owner[0].length)
      }
    }
    if (checkFigures && !line.includes(UNHEARD) && !supported(line)) { marked++; line = `${line} ${UNHEARD}` }
    return line
  })
  return { md: lines.join('\n'), marked, unnamed }
}
