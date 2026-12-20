import { describe, expect, it, vi } from 'vitest'
import { createCallMute } from '../src/main/callMute'
import { readMyMute, type AxNode, type AxWindow } from '../src/main/callNames/parse'
import type { MicState } from '../src/shared/types'

const teams = (label: string, o: { call?: boolean; key?: 'd' | 't' } = {}): AxWindow => ({ title: 'Sync | Microsoft Teams', tree: { r: 'AXWindow', k: [
  { r: 'AXButton', i: 'microphone-button', [o.key ?? 'd']: label },
  ...(o.call === false ? [] : [{ r: 'AXButton', i: 'hangup-button', d: 'Leave' } as AxNode]),
] } })

describe('my own mute, read from the Teams call window', () => {
  it.each([['Mute mic', 'Unmute mic'], ['Disattiva microfono', 'Riattiva microfono']])('the button says what a press would do: %s / %s', (on, off) => {
    expect(readMyMute('teams', [teams(on)])).toBe(false)
    expect(readMyMute('teams', [teams(off)])).toBe(true)
    expect(readMyMute('teams', [teams(`${off} (Ctrl+Shift+M)`, { key: 't' })])).toBe(true)
  })
  it('says nothing for words it does not know, the join screen, two calls that disagree, or another app', () => {
    expect(readMyMute('teams', [teams('Dempen')])).toBeNull()
    expect(readMyMute('teams', [teams('Unmute mic', { call: false })])).toBeNull()
    expect(readMyMute('teams', [teams('Mute mic'), teams('Unmute mic')])).toBeNull()
    expect(readMyMute('meet', [teams('Unmute mic')])).toBeNull()
    expect(readMyMute('teams', [])).toBeNull()
  })
})

describe("Yogurt's mic follows it", () => {
  const setup = (state: MicState = 'on') => {
    const s = { on: true, state: state as MicState | undefined, paused: false }
    const set = vi.fn((_id: string, muted: boolean) => { s.state = muted ? 'off' : 'on'; return true })
    return { s, set, mute: createCallMute({ on: () => s.on, micState: () => s.state, paused: () => s.paused, set }) }
  }
  it('mutes and unmutes once per change, however often the call is read', () => {
    const { set, mute } = setup()
    for (const muted of [false, false, true, true, false, false]) mute.seen('m', muted)
    expect(set.mock.calls).toEqual([['m', true], ['m', false]])
  })
  it('a call already muted when first read turns the mic off', () => {
    const { set, mute } = setup()
    mute.seen('m', true)
    expect(set.mock.calls).toEqual([['m', true]])
  })
  it('never turns on a mic muted in Yogurt before the call was read', () => {
    const { set, mute } = setup('off')
    mute.seen('m', false)
    expect(set).not.toHaveBeenCalled()
  })
  it('a change made by hand in Yogurt stays until the next change in the call', () => {
    const { s, set, mute } = setup()
    mute.seen('m', true); s.state = 'on'; mute.seen('m', true)
    expect(set).toHaveBeenCalledTimes(1)
    mute.seen('m', false); mute.seen('m', true)
    expect(set.mock.calls).toEqual([['m', true], ['m', true]])
  })
  it('waits while the recording is paused or another change is under way, then catches up', () => {
    const { s, set, mute } = setup()
    mute.seen('m', false)
    s.paused = true; mute.seen('m', true); s.paused = false
    s.state = 'muting'; mute.seen('m', true)
    expect(set).not.toHaveBeenCalled()
    s.state = 'on'; mute.seen('m', true)
    expect(set.mock.calls).toEqual([['m', true]])
  })
  it('does nothing while turned off, and starts afresh for a new recording', () => {
    const { s, set, mute } = setup()
    s.on = false; mute.seen('m', true)
    expect(set).not.toHaveBeenCalled()
    s.on = true; mute.seen('m', true); mute.ended('m')
    s.state = 'on'; mute.seen('m', true)
    expect(set).toHaveBeenCalledTimes(2)
  })
})
