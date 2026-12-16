import { expect, it } from 'vitest'
import { CONTROL_OPTION, DICTATION_SHORTCUTS, shortcutLabel, soloChordFrom, soloKeyOf, soloShortcutFrom } from '../src/shared/dictation'

// A right-side modifier alone (Right Shift, the way other dictation apps do it) is a shortcut on a Mac, like Fn
it('records a right-side modifier pressed and let go alone, on a Mac only', () => {
  const up = (code: string, extra: Partial<{ ctrlKey: boolean; altKey: boolean; shiftKey: boolean; metaKey: boolean }> = {}) =>
    ({ code, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...extra })
  expect(soloShortcutFrom(up('ShiftRight'), true)).toBe('RightShift')
  expect(soloShortcutFrom(up('AltRight'), true)).toBe('RightOption')
  expect(soloShortcutFrom(up('MetaRight'), true)).toBe('RightCommand')
  expect(soloShortcutFrom(up('ControlRight'), true)).toBe('RightControl')
  // left keys, another modifier still down, or Windows: not a solo shortcut
  expect(soloShortcutFrom(up('ShiftLeft'), true)).toBeNull()
  expect(soloShortcutFrom(up('ShiftRight', { metaKey: true }), true)).toBeNull()
  expect(soloShortcutFrom(up('ShiftRight'), false)).toBeNull()
})

it('names the key for the Mac helper, and labels it', () => {
  expect(shortcutLabel('Fn', true)).toBe('Fn')
  expect(soloKeyOf('Fn')).toBe('fn')
  expect(soloKeyOf('RightShift')).toBe('right-shift')
  expect(soloKeyOf('CommandOrControl+Shift+Space')).toBeUndefined()
  expect(shortcutLabel('RightShift', true)).toBe('Right ⇧')
  expect(shortcutLabel('RightCommand', true)).toBe('Right ⌘')
})

// Control and Option held together alone (the way other dictation apps do it) start dictation on a Mac, watched by the helper like Fn
it('records Control+Option held alone, on a Mac only', () => {
  const down = (key: string, extra: Partial<{ ctrlKey: boolean; altKey: boolean; shiftKey: boolean; metaKey: boolean }> = {}) =>
    ({ key, ctrlKey: true, altKey: true, shiftKey: false, metaKey: false, ...extra })
  expect(soloChordFrom(down('Alt'), true)).toBe(CONTROL_OPTION)
  expect(soloChordFrom(down('Control'), true)).toBe(CONTROL_OPTION)
  // only one of them, a third modifier, another key, or Windows: not the chord
  expect(soloChordFrom(down('Control', { altKey: false }), true)).toBeNull()
  expect(soloChordFrom(down('Shift', { shiftKey: true }), true)).toBeNull()
  expect(soloChordFrom(down('Alt', { metaKey: true }), true)).toBeNull()
  expect(soloChordFrom(down('a'), true)).toBeNull()
  expect(soloChordFrom(down('Alt'), false)).toBeNull()
  expect(soloKeyOf(CONTROL_OPTION)).toBe('ctrl-option')
  expect(shortcutLabel(CONTROL_OPTION, true)).toBe('⌃⌥')
  expect(DICTATION_SHORTCUTS.darwin).toContain(CONTROL_OPTION)
  expect(DICTATION_SHORTCUTS.win32).not.toContain(CONTROL_OPTION)
})
