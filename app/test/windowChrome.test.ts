import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'
import { titleBarOverlay, windowChrome } from '../src/main/windowChrome'

it('centers the recorder and meeting actions with native chrome without padding the current recorder as a heading', () => {
  const css = readFileSync(new URL('../src/renderer/src/workspace.css', import.meta.url), 'utf8')
  const workspace = readFileSync(new URL('../src/renderer/src/components/Workspace.tsx', import.meta.url), 'utf8')
  expect(css).toContain(':root { --titlebar-height:44px;--titlebar-center:22px; }')
  expect(css).not.toContain(':root[data-chrome=overlay],:root[data-fullscreen] { --titlebar-center')
  expect(css).toMatch(/\.workspace-toolbar \{[^}]*height:var\(--titlebar-height\);[^}]*align-items:center;[^}]*padding:var\(--titlebar-padding\) 56px 0 24px;[^}]*border:0/)
  expect(css).toContain('--titlebar-padding:calc(2 * var(--titlebar-center) - var(--titlebar-height))')
  expect(css).toContain('--titlebar-icon-top:calc(var(--titlebar-center) - var(--icon-button-size) / 2)')
  expect(css).toMatch(/\.workspace-sidebar-toggle \{[^}]*top:var\(--titlebar-icon-top\)/)
  expect(css).toMatch(/#workspace-agenda-actions \{[^}]*top:var\(--titlebar-icon-top\)/)
  expect(css).toMatch(/\.home-agenda-panel \.agenda-header \{[^}]*--button-height:var\(--icon-button-size\);[^}]*padding-block-start:var\(--titlebar-padding\)/)
  expect(css).toContain('.workspace-toolbar-actions { display:flex;align-items:center;')
  expect(css).toContain('#workspace-note-actions,#workspace-actions { --icon-button-size:var(--button-height); }')
  expect(workspace).toMatch(/<header className="workspace-toolbar"[^]*id="workspace-note-actions"[^]*id="workspace-actions"[^]*<RecordingReturn[^]*<\/header>/)
  expect(css).not.toContain('.workspace-toolbar :is([aria-current]')
})

it('a Mac keeps its inset traffic lights and native glass, exactly as before', () => {
  expect(windowChrome('darwin', false)).toEqual({ titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 16, y: 15 }, backgroundColor: '#FFFFFF', vibrancy: 'under-window', visualEffectState: 'active' })
  expect(windowChrome('darwin', true)).toMatchObject({ backgroundColor: '#1B1B1D' })
})

// Windows and Linux too: their buttons sit over the top right of the 44px bar, and Settings' close button went under them
it('Settings starts below the window buttons, which the system draws above the page on every computer', () => {
  const css = readFileSync(new URL('../src/renderer/src/setup.css', import.meta.url), 'utf8')
  const rule = css.match(/^:root:not\(\[data-fullscreen\]\) \.settings-modal\.app-modal \{([^}]+)\}/m)![1]
  expect(rule).toContain('top:max(50%,calc(52px + var(--settings-height) / 2))')
  expect(titleBarOverlay(false).height).toBe(44)
  // the buttons are 14px tall from their top edge
  expect(windowChrome('darwin', false).trafficLightPosition!.y + 14).toBeLessThan(44)
})

it('Windows and Linux: no title or menu bar; the system draws its window buttons over the top right, in the sidebar colours', () => {
  for (const os of ['win32', 'linux']) {
    expect(windowChrome(os, false)).toEqual({ titleBarStyle: 'hidden', titleBarOverlay: { color: '#F3F3F3', symbolColor: '#29292C', height: 44 }, autoHideMenuBar: true, backgroundColor: '#F3F3F3' })
    expect(windowChrome(os, true)).toEqual({ titleBarStyle: 'hidden', titleBarOverlay: { color: '#242425', symbolColor: '#E7E6EB', height: 44 }, autoHideMenuBar: true, backgroundColor: '#242425' })
  }
  expect(titleBarOverlay(true)).toEqual({ color: '#242425', symbolColor: '#E7E6EB', height: 44 })
})

it('reflects native fullscreen state on the document without exposing window controls to the page', async () => {
  const ipc = Object.assign(new EventEmitter(), { send: vi.fn() }), toggleAttribute = vi.fn(), expose = vi.fn()
  vi.doMock('electron', () => ({ ipcRenderer: ipc, contextBridge: { exposeInMainWorld: expose } }))
  vi.stubGlobal('document', { documentElement: { toggleAttribute } })
  try {
    await import('../src/preload/index')
    ipc.emit('window:fullscreen', {}, true)
    ipc.emit('window:fullscreen', {}, false)
    expect(toggleAttribute.mock.calls).toEqual([['data-fullscreen', true], ['data-fullscreen', false]])
    expect(expose).toHaveBeenCalledOnce()
    expect(expose.mock.calls[0][1]).not.toHaveProperty('window')
  } finally {
    vi.unstubAllGlobals()
    vi.doUnmock('electron')
  }
})

it('the sidebar and page reach the top edge without a full-width chrome rule', () => {
  const css = readFileSync(new URL('../src/renderer/src/workspace.css', import.meta.url), 'utf8')
  expect(css).toMatch(/\.workspace-sidebar \{[^}]*inset-block:0;/)
  expect(css).toContain('--reading-surface:var(--bg)')
  expect(css.match(/\.workspace-drag-region \{[^}]*\}/)?.[0]).not.toContain('border')
  expect(css).not.toContain('linear-gradient(var(--chrome) 0 52px')
})
