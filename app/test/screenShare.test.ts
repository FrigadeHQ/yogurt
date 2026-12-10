import { describe, expect, it } from 'vitest'
import { canHideFromScreenShare, createScreenShareShield } from '../src/main/screenShare'

const window = () => {
  const calls: boolean[] = []
  let destroyed = false
  return { calls, destroy: () => { destroyed = true }, setContentProtection: (on: boolean) => calls.push(on), isDestroyed: () => destroyed }
}

describe('hiding Yogurt from screen shares (#292)', () => {
  it('is offered on a Mac and Windows, where Electron can leave a window out of a capture, and not on Linux', () => {
    expect(canHideFromScreenShare('darwin')).toBe(true)
    expect(canHideFromScreenShare('win32')).toBe(true)
    expect(canHideFromScreenShare('linux')).toBe(false)
  })

  it('leaves new windows as they are while off, as before the setting existed', () => {
    const w = window()
    const shield = createScreenShareShield({ os: 'darwin', on: false, windows: () => [w] })
    shield.created(w)
    expect(shield.on()).toBe(false)
    expect(w.calls).toEqual([])
  })

  it('hides every window made while on, from the first one', () => {
    const main = window(), pill = window()
    const shield = createScreenShareShield({ os: 'win32', on: true, windows: () => [main, pill] })
    shield.created(main)
    shield.created(pill)
    expect(main.calls).toEqual([true])
    expect(pill.calls).toEqual([true])
  })

  it('reaches the open windows at once when turned on or off, and skips closed ones', () => {
    const main = window(), card = window(), closed = window()
    closed.destroy()
    const shield = createScreenShareShield({ os: 'darwin', on: false, windows: () => [main, card, closed] })
    shield.set(true)
    expect(shield.on()).toBe(true)
    expect([main.calls, card.calls, closed.calls]).toEqual([[true], [true], []])
    shield.set(true)
    expect(main.calls).toEqual([true])
    shield.set(false)
    expect([main.calls, card.calls]).toEqual([[true, false], [true, false]])
  })

  it('does nothing on Linux, even with the setting saved from another computer', () => {
    const w = window()
    const shield = createScreenShareShield({ os: 'linux', on: true, windows: () => [w] })
    shield.created(w)
    shield.set(true)
    expect(shield.on()).toBe(false)
    expect(w.calls).toEqual([])
  })
})
