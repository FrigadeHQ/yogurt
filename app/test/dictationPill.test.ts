import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import type { DictationView } from '../src/shared/dictation'
import { DictationPill } from '../src/renderer/src/windows/Dictation'

const pill = (view: DictationView) => renderToStaticMarkup(createElement(DictationPill, { view }))

it('shows only the recording wave while listening and its still meter through delivery', () => {
  for (const state of ['listening', 'finishing', 'pasting'] as const) {
    const html = pill({ state })
    expect(html).toContain('widget-pill')
    expect(html).toContain(state === 'listening' ? 'dictation-wave' : 'widget-wave')
    expect(html.replace(/<[^>]*>/g, '')).toBe('')
    expect(html).not.toContain('<path')
  }
})

it.each([
  ['clipboard', 'Couldn’t copy. Try again.'],
  ['microphone-blocked', 'Allow microphone access to dictate.'],
  ['microphone-device', 'Check your microphone and try again.'],
  ['model', 'Finish speech model setup in Yogurt.'],
  ['read', "Couldn't hear that. Try again."],
] as const)('keeps the recovery message for %s', (problem, message) => {
  const html = pill({ state: 'error', problem, maxWidth: 320 })
  expect(html).toContain('max-width:320px')
  expect(html).toContain(message.replaceAll("'", '&#x27;'))
  expect(html.includes('<button')).toBe(problem === 'microphone-blocked' || problem === 'model')
})
