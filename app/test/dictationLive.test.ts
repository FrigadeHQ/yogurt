import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDictation, type DictationView } from '../src/main/dictation/session'
import { DictationPill } from '../src/renderer/src/windows/Dictation'
import { heldWords, sameWords, wordsPaused } from '../src/shared/dictation'

describe('which words stay as a new reading comes in', () => {
  it('holds what was there and brings in only what is new', () => {
    expect(heldWords('', 'please send')).toBe(0)
    expect(heldWords('please send', 'please send the report')).toBe('please send'.length)
    expect(heldWords('please send the report', 'please send the report')).toBe('please send the report'.length)
  })
  // a word heard differently changes where it stands, without coming in again: only words that add to the line do
  it('swaps a word heard differently in place, and brings in only the words after what was there', () => {
    expect(heldWords('please sand the', 'please send the report')).toBe('please send the'.length)
    expect(heldWords('send the repor', 'send the report to')).toBe('send the report'.length)
    expect(heldWords('hello', 'please send')).toBe('please'.length)
  })
  // a real speech model writes the same audio a little differently from one reading to the next
  it('holds words that only changed their capitals or punctuation', () => {
    expect(heldWords('please send the report', 'Please send the report.')).toBe('Please send the report.'.length)
    expect(heldWords('Please send, the report.', 'please send the report to frigade')).toBe('please send the report'.length)
    expect(heldWords('please send the report', 'please um send the report')).toBe('please um send the report'.length)
  })
  it('holds the words a reading from an earlier start says again', () => {
    expect(heldWords('quarterly report to', 'the quarterly report to frigade')).toBe('the quarterly report to'.length)
  })
  // a long take is read from a later start: the words still on screen stay as they are
  it('holds the words a reading from a later start says again', () => {
    expect(heldWords('please send the quarterly report', 'quarterly report to frigade')).toBe('quarterly report'.length)
  })
})

describe('a reading that says nothing new', () => {
  it('is one whose words are all on screen already, whatever their capitals and punctuation', () => {
    expect(sameWords('please send the report', 'please send the report')).toBe(true)
    expect(sameWords('please send the report', 'Please send the report.')).toBe(true)
    // the last word comes and goes between readings of the same audio; a later start says less
    expect(sameWords('please send the report', 'please send the')).toBe(true)
    expect(sameWords('please send the report', 'the report')).toBe(true)
  })
  it('is not one with a new word, or a word heard differently', () => {
    expect(sameWords('', 'please')).toBe(false)
    expect(sameWords('please send the report', 'please send the report to')).toBe(false)
    expect(sameWords('please sand the report', 'please send the report')).toBe(false)
  })
})

describe('when the dots after the words rest', () => {
  const s = 16000
  it('shows them while the person talks, and until what they said has been read', () => {
    expect(wordsPaused(3 * s, 3 * s, 2 * s)).toBe(false)
    expect(wordsPaused(5 * s, 3 * s, 2 * s)).toBe(false)
  })
  it('rests them after a second of quiet with everything read, not in the gap between two words', () => {
    expect(wordsPaused(3.5 * s, 3 * s, 3 * s)).toBe(false)
    expect(wordsPaused(4 * s, 3 * s, 3 * s)).toBe(true)
  })
})

describe('showing what is being said', () => {
  const second = (s = 1) => new Float32Array(16000 * s).fill(0.1)
  let views: DictationView[]
  const make = (o: { live?: boolean; english?: boolean; quick?: (samples: Float32Array, signal: AbortSignal) => Promise<string>; warm?: () => Promise<void> | undefined } = {}) => {
    views = []
    const d = {
      hasSpeech: async () => true,
      read: vi.fn(async () => 'Um, the final words.'),
      words: () => [],
      type: vi.fn(async (_text: string, _signal: AbortSignal, beforePaste: () => void) => { beforePaste(); return 'pasted' as const }),
      show: vi.fn(), hide: vi.fn(), doneSound: vi.fn(), listen: vi.fn(), stopListening: vi.fn(), level: vi.fn(),
      send: (v: DictationView) => { views.push(v) },
      save: vi.fn(),
      warm: o.warm,
      live: () => o.live !== false,
      english: () => o.english === true,
      quick: vi.fn(o.quick ?? (async (s: Float32Array) => `heard ${Math.round(s.length / 16000)} s`)),
    }
    return { d, s: createDictation(d) }
  }
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('off: nothing is read while listening and the pill is told nothing new', async () => {
    const { d, s } = make({ live: false })
    s.press(); s.release()
    for (let i = 0; i < 5; i++) s.audio(second())
    await vi.advanceTimersByTimeAsync(1000)
    expect(d.quick).not.toHaveBeenCalled()
    expect(views).toEqual([{ state: 'listening' }])
    s.press()
    await vi.runAllTimersAsync()
    expect(views).toEqual([{ state: 'listening' }, { state: 'finishing' }, { state: 'pasting' }])
    expect(d.type.mock.calls.map(([text]) => text)).toEqual(['The final words.'])
  })

  it('shows each quick reading as it comes, one at a time, and types only the final reading', async () => {
    const reads: Array<(text: string) => void> = []
    const { d, s } = make({ quick: () => new Promise(resolve => { reads.push(resolve) }) })
    s.press(); s.release()
    expect(views).toEqual([{ state: 'listening', words: '', held: 0 }])
    // too little to read yet
    s.audio(second(0.5))
    expect(d.quick).not.toHaveBeenCalled()
    s.audio(second(0.5))
    expect(d.quick).toHaveBeenCalledOnce()
    // one reading at a time: more audio waits for the answer
    s.audio(second(2))
    expect(d.quick).toHaveBeenCalledOnce()
    reads[0]('please  send\n')
    await vi.advanceTimersByTimeAsync(0)
    expect(views.at(-1)).toEqual({ state: 'listening', words: 'please send', held: 0 })
    s.audio(second(0.1))
    expect(d.quick).toHaveBeenCalledTimes(2)
    expect(d.quick.mock.calls[1][0]).toHaveLength(16000 * 3.1)
    reads[1]('please send the report')
    await vi.advanceTimersByTimeAsync(0)
    expect(views.at(-1)).toEqual({ state: 'listening', words: 'please send the report', held: 'please send'.length })
    // the same words again, or none: nothing to tell the pill
    const told = views.length
    s.audio(second())
    reads[2]('please send the report')
    await vi.advanceTimersByTimeAsync(0)
    s.audio(second())
    reads[3]('')
    await vi.advanceTimersByTimeAsync(0)
    expect(views).toHaveLength(told)

    s.press()
    await vi.runAllTimersAsync()
    expect(d.read).toHaveBeenCalledOnce()
    expect(d.type.mock.calls.map(([text]) => text)).toEqual(['The final words.'])
    expect(d.save).toHaveBeenCalledWith('The final words.', expect.any(Number))
  })

  // the pill shows what will be typed: fillers and stutters come out of each quick reading as they do from the final one
  // a reading of only fillers is told apart from words only where the spoken language is set to English, as when typed
  it('shows each quick reading without its fillers, and a reading of only fillers adds nothing', async () => {
    const reads: Array<(text: string) => void> = []
    const { s } = make({ english: true, quick: () => new Promise(resolve => { reads.push(resolve) }) })
    s.press(); s.release()
    s.audio(second())
    reads[0]('Um, uh')
    await vi.advanceTimersByTimeAsync(0)
    expect(views).toEqual([{ state: 'listening', words: '', held: 0 }])
    s.audio(second())
    reads[1]('Um, so please, uh, send the the report to the team')
    await vi.advanceTimersByTimeAsync(0)
    expect(views.at(-1)).toEqual({ state: 'listening', words: 'So please send the report to the team', held: 0 })
  })

  it('a pause rests the dots once what was said has been read, and going on brings them back', async () => {
    const reads: Array<(text: string) => void> = []
    const { d, s } = make({ quick: () => new Promise(resolve => { reads.push(resolve) }) })
    const quiet = (seconds: number) => new Float32Array(16000 * seconds)
    s.press(); s.release()
    s.audio(second())
    s.audio(second())
    reads[0]('please send')
    await vi.advanceTimersByTimeAsync(0)
    // quiet for a second, but the last of the speech has not been read yet: more words may come
    s.audio(quiet(1))
    expect(views.at(-1)).toEqual({ state: 'listening', words: 'please send', held: 0 })
    reads[1]('please send the report')
    await vi.advanceTimersByTimeAsync(0)
    expect(views.at(-1)).toEqual({ state: 'listening', words: 'please send the report', held: 'please send'.length, paused: true })
    // still quiet: nothing more is read, and there is nothing new to tell the pill
    const told = views.length
    s.audio(quiet(1)); s.audio(quiet(1))
    expect(d.quick).toHaveBeenCalledTimes(2)
    // a click or a cough is read, in case it was a word, but the dots stay at rest
    s.audio(second(0.1))
    expect(d.quick).toHaveBeenCalledTimes(3)
    reads[2]('Please send the report.')
    await vi.advanceTimersByTimeAsync(0)
    expect(views).toHaveLength(told)
    s.audio(quiet(1))
    s.audio(second(0.1)); s.audio(second(0.1))
    expect(views.at(-1)).toEqual({ state: 'listening', words: 'please send the report', held: 'please send'.length })
    expect(views).toHaveLength(told + 1)
  })

  it('tells the pill nothing when a reading only writes the same words differently', async () => {
    const reads: Array<(text: string) => void> = []
    const { s } = make({ quick: () => new Promise(resolve => { reads.push(resolve) }) })
    s.press(); s.release()
    s.audio(second())
    reads[0]('please send the report')
    await vi.advanceTimersByTimeAsync(0)
    const told = views.length
    // capitals and punctuation, the last word gone, the same words from a later start
    for (const again of ['Please send the report.', 'please send the', 'Please, send the report', 'the report.']) {
      s.audio(second())
      reads.at(-1)!(again)
      await vi.advanceTimersByTimeAsync(0)
    }
    expect(reads).toHaveLength(5)
    expect(views).toHaveLength(told)
    // new words: they come in, and the earlier ones stay as they are however they are written now
    s.audio(second())
    reads.at(-1)!('Please send the report to Frigade.')
    await vi.advanceTimersByTimeAsync(0)
    expect(views.at(-1)).toEqual({ state: 'listening', words: 'Please send the report to Frigade.', held: 'Please send the report'.length })
  })

  it('reads only the newest 15 seconds of a long take', async () => {
    const { d, s } = make()
    s.press(); s.release()
    const chunk = () => { const c = new Float32Array(16000); c.fill(0.1); c.fill(0, 8000, 9600); return c }
    for (let i = 0; i < 40; i++) { s.audio(chunk()); await vi.advanceTimersByTimeAsync(0) }
    const last = d.quick.mock.calls.at(-1)![0]
    expect(last.length).toBeLessThanOrEqual(16000 * 15)
    expect(last.length).toBeGreaterThanOrEqual(16000 * 6.5)
  })

  it('a reading still on its way when the person stops is given up, and never shown', async () => {
    let signal: AbortSignal | undefined, answer: ((text: string) => void) | undefined
    const { d, s } = make({ quick: (_s, sig) => new Promise(resolve => { signal = sig; answer = resolve }) })
    s.press(); s.release(); s.audio(second(2))
    s.press()
    expect(signal!.aborted).toBe(true)
    answer!('late words')
    await vi.runAllTimersAsync()
    expect(views.some(v => 'words' in v && v.words === 'late words')).toBe(false)
    expect(d.type.mock.calls.map(([text]) => text)).toEqual(['The final words.'])
  })

  it('waits for a speech model that is still loading, and a failed reading shows nothing', async () => {
    let loaded: (() => void) | undefined
    const { d, s } = make({ warm: () => new Promise<void>(resolve => { loaded = resolve }), quick: async () => { throw new Error('server gone') } })
    s.press(); s.release(); s.audio(second(2))
    expect(d.quick).not.toHaveBeenCalled()
    loaded!()
    await vi.advanceTimersByTimeAsync(0)
    expect(views.at(-1)).toEqual({ state: 'listening', words: '', held: 0 })
    s.audio(second())
    await vi.advanceTimersByTimeAsync(0)
    expect(d.quick).toHaveBeenCalledOnce()
    expect(views.at(-1)).toEqual({ state: 'listening', words: '', held: 0 })
  })

  it('rests after a slow reading: the computer is busy', async () => {
    const { d, s } = make({ quick: () => new Promise(resolve => { setTimeout(() => resolve('slow words'), 900) }) })
    s.press(); s.release(); s.audio(second())
    s.audio(second(3))
    await vi.advanceTimersByTimeAsync(900)
    s.audio(second(0.5))
    expect(d.quick).toHaveBeenCalledOnce()
    s.audio(second(0.5))
    expect(d.quick).toHaveBeenCalledTimes(2)
  })
})

describe('the pill with words', () => {
  const pill = (view: DictationView) => renderToStaticMarkup(createElement(DictationPill, { view }))
  it('is today\'s pill with the option off', () => {
    const html = pill({ state: 'listening' })
    expect(html).not.toContain('dictation-live')
    expect(html).not.toContain('data-live')
  })
  it('is the meter alone until the first words, then the words and the dots', () => {
    const empty = pill({ state: 'listening', words: '', held: 0 })
    expect(empty).toContain('data-live')
    expect(empty).not.toContain('live-dots')
    expect(empty.replace(/<[^>]*>/g, '')).toBe('')
    const html = pill({ state: 'listening', words: 'please send the report', held: 11 })
    expect(html).toContain('data-testid="dictation-words"')
    expect(html).toContain('dir="auto"')
    expect(html).toContain('<span>please send</span><span class="dictation-burst"> the report</span>')
    expect(html).toContain('live-dots')
    // read out by the pill's own label, not word by word
    expect(html).toContain('aria-label="Listening…"')
    expect(html).not.toContain('data-paused')
  })
  it('marks a pause, for the dots to fade and the pill to close over their place', () => {
    const html = pill({ state: 'listening', words: 'please send the report', held: 22, paused: true })
    expect(html).toContain('data-paused')
    expect(html).toContain('please send the report')
    expect(pill({ state: 'listening', words: '', held: 0, paused: true })).not.toContain('data-paused')
  })
})
