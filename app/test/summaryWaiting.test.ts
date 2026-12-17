import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it } from 'vitest'
import { setLanguage } from '../src/shared/i18n'
import { SummaryWaiting } from '../src/renderer/src/components/SummaryWaiting'

afterEach(() => setLanguage('en'))

it('announces summarizing once, with a decorative two-section outline', () => {
  const html = renderToStaticMarkup(createElement(SummaryWaiting))
  expect(html).toContain('data-testid="note-enhanced-waiting"')
  expect(html).toContain('aria-live="polite"')
  expect(html).toContain('class="summary-outline" aria-hidden="true"')
  expect(html.match(/summary-outline-heading/g)).toHaveLength(2)
  expect(html.match(/class="summary-outline-bullet"/g)).toHaveLength(4)
  expect(html.match(/Summarizing…/g)).toHaveLength(1)
  expect(html).toContain('sr-only')
  expect(html).not.toContain('Reading a long meeting')
})

it('keeps the outline without a visible count for a single part', () => {
  const html = renderToStaticMarkup(createElement(SummaryWaiting, { reading: { current: 1, parts: [{ startMs: 0, endMs: 90_000 }] } }))
  expect(html).toContain('summary-outline')
  expect(html).not.toContain('<ol')
  expect(html.replace(/<span [^>]*aria-live="polite".*?<\/span>/, '')).not.toContain('Part 1 of 1')
})

const reading = { current: 3, parts: [
  { startMs: 500, endMs: 624_000, name: 'Launch plan' }, { startMs: 625_000, endMs: 2_300_000 },
  { startMs: 2_301_000, endMs: 3_605_000 }, { startMs: 3_606_000, endMs: 4_000_000 },
] }

it('lists each stretch in order, including an unnamed completed part, then summary generation', () => {
  const html = renderToStaticMarkup(createElement(SummaryWaiting, { reading }))
  const rows = [...html.matchAll(/<li\b.*?<\/li>/g)].map(m => m[0])
  expect(rows.map(row => row.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim())).toEqual([
    'Read 0:00 – 10:24 Launch plan', 'Read 10:25 – 38:20', '38:21 – 1:00:05', 'Waiting 1:00:06 – 1:06:40', 'Generate summary',
  ])
  expect(rows.filter(row => row.includes('aria-current="step"'))).toEqual([rows[2]])
  expect(html).not.toContain('summary-outline')
})

it('keeps all twelve ranges available while reading the last one', () => {
  const parts = Array.from({ length: 12 }, (_, i) => ({ startMs: i * 600_000, endMs: (i + 1) * 600_000 }))
  const html = renderToStaticMarkup(createElement(SummaryWaiting, { reading: { current: 12, parts } }))
  expect(html).toContain('Part 12 of 12')
  expect(html.match(/ – /g)).toHaveLength(12)
  expect(html).toContain('0:00 – 10:00')
  expect(html).toMatch(/aria-current="step".*1:50:00 – 2:00:00.*Generate summary/)
})

it('announces only the localized status and count, leaving the list outside the live region', () => {
  setLanguage('fr')
  expect(renderToStaticMarkup(createElement(SummaryWaiting))).toContain('Résumé en cours…')
  const html = renderToStaticMarkup(createElement(SummaryWaiting, { reading }))
  expect(html).toContain('Lecture de la transcription')
  expect(html).toContain('Générer le résumé')
  expect(html).toContain('aria-hidden="true">Partie 3 sur 4<')
  expect(html.match(/aria-live="polite"|role="status"/g)).toHaveLength(1)
  expect(html).toMatch(/<span [^>]*aria-live="polite"[^>]*>Résumé en cours… Partie 3 sur 4<\/span>/)
})

it('shows the parts without adding a second outline during a rewrite', () => {
  const html = renderToStaticMarkup(createElement(SummaryWaiting, { outline: false, reading }))
  expect(html).toContain('Launch plan')
  expect(html).toContain('Summarizing… Part 3 of 4')
  expect(html).not.toContain('summary-outline')
})
