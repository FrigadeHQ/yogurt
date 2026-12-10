import { describe, expect, it } from 'vitest'
import { createMicSignal, SILENT_MS, SILENT_PEAK } from '../src/main/micSignal'

/** a 100 ms frame whose loudest sample is peak */
const frame = (peak: number) => Float32Array.from({ length: 1600 }, (_, i) => (i === 7 ? peak : 0))
type Change = 'silent' | 'back'
/** 100 ms frames on meeting time, as the helper sends them; returns what the detector said */
function feed(d: ReturnType<typeof createMicSignal>, fromMs: number, count: number, peak: number | ((i: number) => number)): Change[] {
  const out: Change[] = []
  for (let i = 0; i < count; i++) {
    const change = d.frame(frame(typeof peak === 'number' ? peak : peak(i)), fromMs + i * 100)
    if (change) out.push(change)
  }
  return out
}

describe('a mic that hears nothing (#169)', () => {
  it('says nothing for quiet or short silence, and says so exactly once after 30 s', () => {
    const d = createMicSignal()
    // a live mic's noise floor: quiet, but not dead
    expect(feed(d, 0, 100, 1e-3)).toEqual([])
    expect(feed(d, 10_000, 300, 0)).toEqual([])
    expect(d.frame(frame(0), 40_000)).toEqual('silent')
    expect(feed(d, 40_100, 300, 0)).toEqual([])
  })

  it('anything under -80 dBFS counts as nothing, including exact zeros', () => {
    const d = createMicSignal()
    expect(feed(d, 0, 300, SILENT_PEAK / 2)).toEqual([])
    expect(d.frame(frame(SILENT_PEAK * 2), 30_000)).toBeUndefined()
    const zero = createMicSignal()
    expect(feed(zero, 0, 300, 0)).toEqual([])
    expect(zero.frame(frame(0), 30_000)).toEqual('silent')
  })

  it('a single sample of signal starts the window over', () => {
    const d = createMicSignal()
    feed(d, 0, 200, 0)
    expect(d.frame(frame(0.2), 20_000)).toBeUndefined()
    expect(feed(d, 20_100, 299, 0)).toEqual([])
    expect(d.frame(frame(0), 50_100)).toEqual('silent')
  })

  it('says back when signal returns, and can say silent again later', () => {
    const d = createMicSignal()
    feed(d, 0, 301, 0)
    expect(d.frame(frame(0.05), 30_100)).toEqual('back')
    expect(feed(d, 30_200, 300, 0)).toEqual([])
    expect(d.frame(frame(0), 60_200)).toEqual('silent')
  })

  it('a gap in the stream (paused or restarted) starts the window over', () => {
    const d = createMicSignal()
    feed(d, 0, 250, 0)
    // nothing for 5 s, then silence again: not 30 s of evidence
    expect(feed(d, 30_000, 50, 0)).toEqual([])
  })

  it('reset says whether a silent hint was up, and forgets everything', () => {
    const d = createMicSignal()
    expect(d.reset()).toBe(false)
    feed(d, 0, 300, 0)
    expect(d.frame(frame(0), 30_000)).toEqual('silent')
    expect(d.reset()).toBe(true)
    expect(d.reset()).toBe(false)
    expect(feed(d, 31_000, 300, 0)).toEqual([])
  })
})
