import { afterEach, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'node:fs'
import { AskConversation } from '../src/renderer/src/components/AskConversation'
import type { ConversationView } from '../src/shared/types'

afterEach(() => vi.unstubAllGlobals())
function render(draft: string, panel = false) {
  vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) })
  const initial: ConversationView = { id: 'sample-chat', title: '', chips: [], draft, draftChips: [], firstChips: null, turns: [], waitsForMeeting: false, waitsForModel: false }
  return renderToStaticMarkup(createElement(AskConversation, { id: initial.id, initial, panel, home: !panel, onSelect() {}, onDeleted() {}, onSource() {} }))
}
it('keeps home starters in the layout but inaccessible while drafting, including mentions', () => {
  for (const draft of ['', 'W', '@']) {
    const html = render(draft), container = html.match(/<div data-testid="chat-starters"[^>]*>/)?.[0]
    expect(container).toBeTruthy()
    expect(html.match(/data-testid="chat-starter"/g)).toHaveLength(3)
    if (draft) {
      expect(container).toContain('aria-hidden="true"')
      expect(container).toContain('inert=""')
      expect(html.match(/data-testid="chat-starter" disabled=""/g)).toHaveLength(3)
    } else expect(container).not.toContain('aria-hidden')
  }
  const css = readFileSync(new URL('../src/renderer/src/workspace.css', import.meta.url), 'utf8')
  const hiddenRule = css.match(/\.ask-home-starters\[aria-hidden=true\] \{([^}]+)\}/)?.[1]
  expect(hiddenRule).toContain('visibility:hidden')
  expect(hiddenRule).not.toMatch(/display\s*:|height\s*:/)
})
it('preserves the note panel suggestion behavior', () => {
  expect(render('', true)).toContain('data-testid="chat-suggestions"')
  expect(render('@', true)).not.toContain('data-testid="chat-suggestions"')
})

it.each([false, true])('shows the real meeting starters before its conversation resolves (recording %s)', recording => {
  vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) })
  for (const id of ['', 'resolved-id']) {
    const html = renderToStaticMarkup(createElement(AskConversation, { id, panel: true, recording, onSelect() {}, onDeleted() {}, onSource() {} }))
    expect(html.match(/data-testid="chat-suggestion"/g)).toHaveLength(3)
    expect(html).toContain(recording ? 'What did I just miss?' : 'What was decided?')
    expect(html).not.toContain('chat-thread-loading')
    expect(html).not.toContain('What are my next steps this week?')
  }
})

it('renders an empty conversation or its actual messages without inventing history', () => {
  vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) })
  for (const populated of [false, true]) {
    const initial: ConversationView = { id: 'loaded-chat', title: '', chips: [], draft: '', draftChips: [], firstChips: populated ? [] : null,
      turns: populated ? [{ id: 1, question: 'Who owns the launch?', answer: 'Rhea owns the launch.', status: 'done', sources: [] }] : [], waitsForMeeting: false, waitsForModel: false }
    const html = renderToStaticMarkup(createElement(AskConversation, { id: initial.id, initial, panel: true, onSelect() {}, onDeleted() {}, onSource() {} }))
    expect(html.includes('chat-suggestions')).toBe(!populated)
    expect(html.includes('Rhea owns the launch.')).toBe(populated)
    expect(html).not.toContain('chat-thread-loading')
  }
})
