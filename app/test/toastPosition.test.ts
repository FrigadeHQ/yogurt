import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

const css = ['styles.css', 'workspace.css'].map(file =>
  readFileSync(new URL(`../src/renderer/src/${file}`, import.meta.url), 'utf8')).join('\n')

it('anchors the fixed stack to the window or the bottom inline-start corner of docked Ask', () => {
  const normal = css.match(/^\.app-toast-viewport \{([^}]+)\}/m)![1]
  expect(normal).toContain('position:fixed;inset-inline-end:24px;')
  expect(normal).toContain('bottom:max(20px,12px + max(anchor(--note-footer top,0px),anchor(--note-notice top,0px),anchor(--note-ask top,0px),anchor(--ask-composer top,0px),anchor(--transcript-player top,0px)))')
  expect(css).toContain('.chat-panel[open]:not([aria-modal=true]) { anchor-name:--docked-ask; }')
  const beside = css.match(/\[data-beside-ask\] \.app-toast-viewport \{([^}]+)\}/)![1]
  expect(beside).toContain('inset-inline-end:calc(anchor(--docked-ask start) + 12px)')
  expect(beside).toContain('bottom:anchor(--docked-ask bottom)')
})

it('clears the footer, docked composer and visible player without reserving space in the page', () => {
  expect(css).toMatch(/\.note-footer\s*\{[^}]*anchor-name:--note-footer;/)
  expect(css).toMatch(/\.ask-conversation:not\(\.ask-landing\) \.ask-composer\s*\{[^}]*anchor-name:--ask-composer;/)
  expect(css).toMatch(/\.transcript-player-dock:not\(\[data-hidden=true\]\) > \.transcript-player\s*\{[^}]*anchor-name:--transcript-player;/)
  expect(css).not.toContain('--toast-clearance')
})

it('floats the attendee notice on the Ask row, so the footer reserves nothing for it and toasts clear it only when it wraps', () => {
  expect(css).toMatch(/^\.note-footer:has\(> :not\([^)]*\.note-notice,[^)]*\)\) \{ padding-bottom:72px; \}/m)
  expect(css).toMatch(/^\.note-footer>\.note-notice \{[^}]*anchor-name:--note-notice;position:absolute;inset-block-end:18px;[^}]*min-height:40px;/m)
})

it('keeps the pointer inside an open stack on its way from one toast to the next', () => {
  expect(css).toMatch(/^\.app-toast::after \{[^}]*top:100%;height:calc\(min\(var\(--toast-index,0\),1\) \* /m)
})

it('makes a toast as wide as what it says, on one row, with room beside two lines of text', () => {
  expect(css.match(/^\.app-toast \{([^}]+)\}/m)![1]).toContain('width:max-content;max-width:100%;')
  const row = css.match(/^\.app-toast-content \{([^}]+)\}/m)![1]
  expect(row).toContain('display:flex;align-items:flex-start;')
  expect(row).not.toContain('flex-wrap')
  expect(css).toMatch(/^\.app-toast-message \{[^}]*flex:1 1 auto;min-width:0;/m)
  expect(css).toContain('.app-toast:has(.app-toast-description) { min-width:min(320px,100%); }')
})

it('keeps an action and its close together at the middle of a longer toast, and a lone close on the first line', () => {
  expect(css).toContain('.app-toast-content>.workspace-button,.app-toast-content>.workspace-button+.workspace-icon { align-self:center; }')
  expect(css).not.toMatch(/^\.app-toast-content>\.workspace-icon \{[^}]*align-self/m)
})

it('gives the toasts behind the front one its width once their text has faded, so a closed stack is one deck', () => {
  expect(css).toContain('.app-toast:not(:has(>[data-behind])) { anchor-name:--toast-front; }')
  expect(css).toContain('.app-toast:has(>[data-behind]):not([data-expanded]) { animation:toast-deck 0s var(--dur-micro) forwards; }')
  expect(css).toContain('@keyframes toast-deck { to { width:anchor-size(--toast-front width);min-width:0; } }')
})
