import { describe, expect, it } from 'vitest'
import { floatingType, floatOverFullScreen } from '../src/main/float'

describe('floating windows (widget, card)', () => {
  it('show over full-screen apps and keep Yogurt in the Dock', () => {
    const calls: unknown[][] = []
    floatOverFullScreen({ setAlwaysOnTop: (...a: unknown[]) => calls.push(['top', ...a]), setVisibleOnAllWorkspaces: (...a: unknown[]) => calls.push(['all', ...a]) })
    expect(calls).toEqual([
      ['top', true, 'floating'],
      // without skipTransformProcessType Electron turns the whole app into a menu-bar-only one and the Dock icon goes
      ['all', true, { visibleOnFullScreen: true, skipTransformProcessType: true }],
    ])
  })
})

describe('floating window type', () => {
  it("a Mac keeps the widget's non-activating panel and the card's plain window", () => {
    expect(floatingType('darwin', 'panel')).toBe('panel')
    expect(floatingType('darwin')).toBeUndefined()
  })
  it('Windows and Linux use a tool window: never in Alt+Tab or the taskbar, kept above (no panels there)', () => {
    for (const os of ['win32', 'linux']) {
      expect(floatingType(os, 'panel')).toBe('toolbar')
      expect(floatingType(os)).toBe('toolbar')
    }
    expect(floatingType('win32', 'panel', false)).toBe('toolbar')
  })
  it('Linux makes a window that never takes focus a notification, which window managers never focus (#193)', () => {
    // a toolbar that refuses focus still gets it on some (Mango on Wayland): the keyboard is then stuck on Yogurt
    expect(floatingType('linux', 'panel', false, true, false)).toBe('notification')
    expect(floatingType('linux', undefined, false, true, false)).toBe('notification')
    expect(floatingType('darwin', 'panel', false)).toBe('panel')
  })
  it('Hyprland never clicks an XWayland notification window: a window people click stays a tool window there', () => {
    expect(floatingType('linux', 'panel', false, true, true)).toBe('toolbar')
    // the dictation pill is never clicked: it stays a notification, so the app being typed in keeps the keyboard
    expect(floatingType('linux', 'panel', false, false, true)).toBe('notification')
    expect(floatingType('darwin', 'panel', false, true, true)).toBe('panel')
  })
  it('knows Hyprland by its instance signature', () => {
    const was = process.env.HYPRLAND_INSTANCE_SIGNATURE
    try {
      process.env.HYPRLAND_INSTANCE_SIGNATURE = 'abc'
      expect(floatingType('linux', 'panel', false)).toBe('toolbar')
      delete process.env.HYPRLAND_INSTANCE_SIGNATURE
      expect(floatingType('linux', 'panel', false)).toBe('notification')
    } finally {
      if (was === undefined) delete process.env.HYPRLAND_INSTANCE_SIGNATURE
      else process.env.HYPRLAND_INSTANCE_SIGNATURE = was
    }
  })
})
