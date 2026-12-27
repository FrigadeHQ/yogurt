import { describe, expect, it } from 'vitest'
import { learnNames, type HeardLine } from '../src/main/voices/learned'

// made-up voices: each person a direction of their own, every window a little off it
const DIM = 16
let seed = 7
const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5 }
const voice = (person: number, noise = 0.25): Float32Array => {
  const v = new Float32Array(DIM)
  for (let i = 0; i < DIM; i++) v[i] = (i % 4 === person ? 1 : 0) + rand() * noise + 0.5 // +0.5: what every window shares
  return v
}
let at = 0
const line = (name: string | null, person: number, seconds = 6): HeardLine => {
  const startMs = at; at += seconds * 1000
  return { startMs, endMs: at, name, embs: Array.from({ length: Math.max(1, Math.round(seconds / 0.75)) }, () => voice(person)) }
}
const call = () => { at = 0; return [...Array(12)].flatMap((_, i) => [line('Ana Ruiz', 0), line('Bo Park', 1), line('Cy Lee', 2)].slice(0, i % 2 ? 3 : 2)) }

describe('names for a call, from the voices of the lines the call app named', () => {
  it('a line named for the wrong person (two people talking at once) takes the name its voice has', () => {
    const lines = [...call(), line('Ana Ruiz', 1, 1.5), line('Bo Park', 2, 1)]
    const out = learnNames(lines)
    expect(out.slice(-2)).toEqual(['Bo Park', 'Cy Lee'])
    // and every line the app named right keeps its name
    expect(out.slice(0, -2)).toEqual(lines.slice(0, -2).map((l) => l.name))
  })
  it('a line the app named no one for gets the name its voice has', () => {
    expect(learnNames([...call(), line(null, 2, 3)]).at(-1)).toBe('Cy Lee')
  })
  it('a line whose voice is no one\'s clearly keeps what it had: a name stays, no name stays none', () => {
    const between = (name: string | null): HeardLine => { const a = voice(0, 0), b = voice(1, 0); const startMs = at; at += 2000; return { startMs, endMs: at, name, embs: [a.map((x, i) => (x + b[i]) / 2)] } }
    const lines = [...call(), between('Cy Lee'), between(null)]
    expect(learnNames(lines).slice(-2)).toEqual(['Cy Lee', null])
  })
  it('a line with nothing heard keeps what it had', () => {
    const lines = [...call(), { startMs: at, endMs: at + 300, name: null, embs: [] }, { startMs: at + 300, endMs: at + 600, name: 'Bo Park', embs: [] }]
    expect(learnNames(lines).slice(-2)).toEqual([null, 'Bo Park'])
  })
  it('only names the call app gave are ever written: never a number', () => {
    const out = learnNames([...call(), line(null, 3, 6), line(null, 3, 6)])
    expect(new Set(out.filter(Boolean))).toEqual(new Set(['Ana Ruiz', 'Bo Park', 'Cy Lee']))
  })
  it('someone with too little named speech to know their voice is not learned: nothing is given to or taken from them', () => {
    at = 0
    const lines = [...[...Array(10)].flatMap(() => [line('Ana Ruiz', 0), line('Bo Park', 1)]), line('Cy Lee', 2, 2), line(null, 2, 3)]
    const out = learnNames(lines)
    expect(out.at(-2)).toBe('Cy Lee')
    expect(out.at(-1)).toBeNull()
  })
  it('with one person named there is no one to tell apart: nothing changes', () => {
    at = 0
    const lines = [...[...Array(10)].map(() => line('Ana Ruiz', 0)), line(null, 1, 4)]
    expect(learnNames(lines)).toEqual(lines.map((l) => l.name))
  })
})
