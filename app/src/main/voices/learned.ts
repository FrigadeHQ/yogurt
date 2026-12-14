/**
 * Names for a call, made surer by the voices. A call app names the person it shows talking, one at a time, so a quick
 * word said over someone else gets the other person's name, and a line said while the app showed no one gets none.
 * The lines it named are examples of each person's voice: every line is then held against those voices, and takes the
 * name its own voice has when that is clear. Only names the call app gave are ever written, never a number, and a line
 * whose voice is no one's clearly keeps what it had. Nothing about a voice is kept afterwards.
 *
 * This is not the telling apart of a room on one microphone (run.ts, cluster.ts): there nobody is known and the voices
 * are grouped blind; here the people are known and their voices are learned from the call app's own names.
 */

/** a line of the other side: the name the call app gave it (or none) and what its windows sound like (run.ts) */
export type HeardLine = { startMs: number; endMs: number; name: string | null; embs: ArrayLike<number>[] }

/** a named line this long is an example of its person's voice: a shorter one may be a word said over someone else */
const EXAMPLE_MS = 4000
/** a voice is known from at least this many example windows (about 8 seconds of speech) */
const MIN_EXAMPLES = 8
/** a line takes a voice's name when it is this much nearer to it than to the next voice (cosine) */
const MARGIN = 0.15
/** the voices are worked out again from the windows that agree with their name, this many times */
const ROUNDS = 2

type Vec = Float64Array
const dot = (a: Vec, b: Vec) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s }
const unit = (v: Vec): Vec => { const n = Math.sqrt(dot(v, v)) || 1; return v.map((x) => x / n) }
const mean = (vs: Vec[]): Vec => { const m = new Float64Array(vs[0].length); for (const v of vs) for (let i = 0; i < m.length; i++) m[i] += v[i] / vs.length; return m }

/** The name each line should have, in the lines' order: its own, or the one its voice has */
export function learnNames(lines: HeardLine[]): Array<string | null> {
  const asIs = lines.map((l) => l.name)
  const raw = lines.map((l) => l.embs.map((e) => unit(Float64Array.from(e))))
  const every = raw.flat()
  if (!every.length) return asIs
  // what every window shares (the call's codec, the room) is taken off, leaving the voice
  const shared = mean(every)
  const heard = raw.map((vs) => vs.map((v) => unit(v.map((x, i) => x - shared[i]))))

  const examples = new Map<string, Vec[]>()
  lines.forEach((l, i) => { if (l.name && l.endMs - l.startMs >= EXAMPLE_MS) examples.set(l.name, [...(examples.get(l.name) ?? []), ...heard[i]]) })
  const people = [...examples].filter(([, vs]) => vs.length >= MIN_EXAMPLES).map(([name]) => name)
  // one voice known: there is no one to tell it apart from
  if (people.length < 2) return asIs

  let voices = people.map((name) => unit(mean(examples.get(name)!)))
  const nearest = (v: Vec) => { let best = 0; for (let k = 1; k < voices.length; k++) if (dot(voices[k], v) > dot(voices[best], v)) best = k; return best }
  for (let round = 0; round < ROUNDS; round++) {
    // a person's windows that sound like them: the ones said over someone else drop out
    const agree = people.map((name, k) => lines.flatMap((l, i) => (l.name === name ? heard[i].filter((v) => nearest(v) === k) : [])))
    voices = voices.map((v, k) => (agree[k].length >= MIN_EXAMPLES ? unit(mean(agree[k])) : v))
  }

  return lines.map((l, i) => {
    // nothing heard, or someone whose voice was never learned: nothing is given to them or taken from them
    if (!heard[i].length || (l.name && !people.includes(l.name))) return l.name
    const scores = voices.map((v) => heard[i].reduce((s, w) => s + dot(v, w), 0) / heard[i].length)
    const order = scores.map((_, k) => k).sort((a, b) => scores[b] - scores[a])
    return scores[order[0]] - scores[order[1]] >= MARGIN ? people[order[0]] : l.name
  })
}
