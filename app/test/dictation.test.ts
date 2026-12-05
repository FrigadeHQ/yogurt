import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { spellWords } from '../src/main/dictation/words'
import { createHistory } from '../src/main/dictation/history'
import { createDictation, HOLD_MS, PARTIAL_EVERY_MS, type DictationView } from '../src/main/dictation/session'
import { heldKeys } from '../src/shared/dictation'

describe('custom words in a dictation', () => {
  it('spells a word as the person typed it, whatever case the model heard', () => {
    expect(spellWords('send it to frigade and yogurt', ['Frigade'])).toBe('send it to Frigade and yogurt')
  })
  it('joins a word the model heard as two', () => {
    expect(spellWords('ask the post hog team', ['PostHog'])).toBe('ask the PostHog team')
    expect(spellWords('the open-ai bill', ['OpenAI'])).toBe('the OpenAI bill')
  })
  it('never changes part of a longer word', () => {
    expect(spellWords('said it again', ['AI'])).toBe('said it again')
    expect(spellWords('an ai tool', ['AI'])).toBe('an AI tool')
  })
  it('takes a word heard one letter off as the person\'s own (long words only)', () => {
    expect(spellWords('the post hoc dashboard, with frigate.', ['PostHog', 'Frigade'])).toBe('the PostHog dashboard, with Frigade.')
    // short words need every letter: "Sam" never becomes "Sal"
    expect(spellWords('ask sal', ['Sam'])).toBe('ask sal')
    expect(spellWords('a big brigade', ['Frigade'])).toBe('a big brigade')
  })
  it('keeps the text when there are no words', () => {
    expect(spellWords('hello there', [])).toBe('hello there')
  })
})

describe('the shortcut\'s keys to watch while held', () => {
  it('names the modifiers each computer has', () => {
    expect(heldKeys('CommandOrControl+Shift+Space', true)).toBe('cmd,shift')
    expect(heldKeys('CommandOrControl+Alt+K', false)).toBe('ctrl,alt')
    expect(heldKeys('Control+Super+D', false)).toBe('ctrl,win')
    expect(heldKeys('F5', true)).toBe('')
  })
})

describe('dictation history', () => {
  it('keeps the newest first, at most max, and forgets one or all', () => {
    const h = createHistory(join(mkdtempSync(join(tmpdir(), 'dict-')), 'dictations.json'), 2)
    h.add('one', 1000); h.add('two', 1000); h.add('three', 1000)
    expect(h.list().map((d) => d.text)).toEqual(['three', 'two'])
    h.remove(h.list()[0].id)
    expect(h.list().map((d) => d.text)).toEqual(['two'])
    h.clear()
    expect(h.list()).toEqual([])
  })
  it('starts empty when the file is missing or broken', () => {
    expect(createHistory(join(tmpdir(), 'nope', 'missing.json')).list()).toEqual([])
  })
})

describe('a dictation', () => {
  const second = (s = 1) => new Float32Array(16000 * s).fill(0.1)
  let views: DictationView[]
  const make = (o: { read?: (s: Float32Array, partial: boolean) => Promise<string>; paste?: () => Promise<'pasted' | 'no-permission' | 'failed'> } = {}) => {
    views = []
    const d = {
      read: vi.fn(o.read ?? (async (s: Float32Array) => `heard ${Math.round(s.length / 16000)} s of frigade`)),
      words: () => ['Frigade'],
      type: vi.fn(o.paste ?? (async () => 'pasted' as const)),
      show: vi.fn(), hide: vi.fn(), listen: vi.fn(), stopListening: vi.fn(),
      send: (v: DictationView) => { views.push(v) },
      save: vi.fn(),
    }
    return { d, s: createDictation(d) }
  }
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('shows what is heard while the person talks, then types the whole of it with their spelling', async () => {
    const { d, s } = make()
    s.press(); s.release()
    expect(d.show).toHaveBeenCalled(); expect(d.listen).toHaveBeenCalled()
    s.audio(second(2))
    await vi.advanceTimersByTimeAsync(PARTIAL_EVERY_MS)
    expect(views.at(-1)).toMatchObject({ state: 'listening', text: 'heard 2 s of Frigade' })
    s.audio(second(1))
    s.press()
    await vi.runAllTimersAsync()
    expect(d.stopListening).toHaveBeenCalled()
    expect(d.type).toHaveBeenCalledWith('heard 3 s of Frigade')
    expect(d.save).toHaveBeenCalledWith('heard 3 s of Frigade', 3000)
    expect(d.hide).toHaveBeenCalled()
  })

  it('held down: letting go types it (push to talk)', async () => {
    const { d, s } = make()
    s.press(); s.audio(second(2))
    await vi.advanceTimersByTimeAsync(HOLD_MS + 100)
    s.release()
    await vi.runAllTimersAsync()
    expect(d.type).toHaveBeenCalledWith('heard 2 s of Frigade')
  })

  it('a quick tap keeps listening until the next press; presses while the keys are still down count once', async () => {
    const { d, s } = make()
    s.press(); s.audio(second(2))
    s.press()
    await vi.advanceTimersByTimeAsync(100)
    s.release()
    await vi.advanceTimersByTimeAsync(2000)
    expect(s.active()).toBe(true)
    s.press()
    await vi.runAllTimersAsync()
    expect(d.type).toHaveBeenCalledOnce()
  })

  it('escape twice throws a dictation away: nothing typed or kept', async () => {
    const { d, s } = make()
    s.press(); s.audio(second(2))
    s.escape(); s.escape()
    await vi.runAllTimersAsync()
    expect(d.type).not.toHaveBeenCalled(); expect(d.save).not.toHaveBeenCalled()
    expect(d.hide).toHaveBeenCalled()
    expect(s.active()).toBe(false)
  })

  it('one escape alone does nothing', async () => {
    const { s } = make()
    s.press(); s.escape()
    await vi.advanceTimersByTimeAsync(2000)
    expect(s.active()).toBe(true)
  })

  it('nothing said: nothing typed', async () => {
    const { d, s } = make({ read: async () => '' })
    s.press(); s.release(); s.audio(second(1)); s.press()
    await vi.runAllTimersAsync()
    expect(d.type).not.toHaveBeenCalled()
    expect(d.hide).toHaveBeenCalled()
  })

  it('without permission to paste, says the words are copied and keeps them', async () => {
    const { d, s } = make({ paste: async () => 'no-permission' })
    s.press(); s.release(); s.audio(second(1)); s.press()
    await vi.advanceTimersByTimeAsync(100)
    expect(views.at(-1)).toMatchObject({ state: 'copied', reason: 'no-permission' })
    expect(d.save).toHaveBeenCalled()
    await vi.runAllTimersAsync()
    expect(d.hide).toHaveBeenCalled()
  })

  it('a reading that fails says so instead of typing something half done', async () => {
    const { d, s } = make({ read: async (_s, partial) => { if (partial) return 'part'; throw new Error('server gone') } })
    s.press(); s.release(); s.audio(second(1)); s.press()
    await vi.advanceTimersByTimeAsync(100)
    expect(views.at(-1)).toMatchObject({ state: 'error' })
    expect(d.type).not.toHaveBeenCalled()
  })
})
