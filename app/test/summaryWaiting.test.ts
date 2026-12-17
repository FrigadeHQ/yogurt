import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it } from 'vitest'
import { setLanguage } from '../src/shared/i18n'
import type { NoteView } from '../src/shared/types'
import { summaryStep, SummaryWaiting } from '../src/renderer/src/components/SummaryWaiting'

afterEach(() => setLanguage('en'))

function steps(notes: Partial<NoteView>, hasTranscript = true) {
  const step = summaryStep({ status: 'waiting', draft: '', ...notes })
  const html = renderToStaticMarkup(createElement(SummaryWaiting, { step, input: hasTranscript ? 'transcript' : 'notes' }))
  const rows = [...html.matchAll(/<li\b.*?<\/li>/g)].map(m => m[0])
  const text = (row: string) => row.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
  return { html, label: step.label, rows: rows.map(text), current: rows.filter(row => row.includes('aria-current="step"')).map(text) }
}

it.each([
  { status: 'waiting', reading: 'transcript' },
  { status: 'writing', reading: 'transcript' },
  { status: 'writing', reading: { current: 1, parts: [{ startMs: 0, endMs: 90_000 }] } },
] satisfies Partial<NoteView>[])('shows the two tasks without a count for a single read (%j)', notes => {
  const { html, rows, current, label } = steps(notes)
  expect(rows).toEqual(['Reading the transcript', 'Writing the summary'])
  expect(current).toEqual(['Reading the transcript'])
  expect(label).toBe('Reading the transcript')
  expect(html).not.toContain('Part 1 of 1')
})

it('marks writing after the read, including a revision with no public draft', () => {
  for (const draft of ['', '## ']) {
    const { rows, current, label } = steps({ status: 'writing', draft })
    expect(rows).toEqual(['Reading the transcript · Read', 'Writing the summary'])
    expect(current).toEqual(['Writing the summary'])
    expect(label).toBe('Writing the summary')
  }
})

it('does not claim to read a transcript for typed notes', () => {
  expect(steps({ reading: 'notes' }, false).current).toEqual(['Reading your notes'])
  for (const status of ['waiting', 'writing'] as const) {
    expect(steps({ status }, false).html).not.toContain('Reading the transcript')
  }
})

it('shows the reason for a wait before the read and clears it when reading starts', () => {
  expect(steps({}).current).toEqual(['Waiting'])
  const held = steps({ held: 'dictation', reading: 'transcript' })
  expect(held.current).toEqual(['Waiting for dictation to finish'])
  expect(held.label).toBe('Waiting for dictation to finish')
  const loading = steps({ step: 'loading' })
  expect(loading.current).toEqual(['Loading the model…'])
  expect(loading.label).toBe('Loading the model…')
  expect(steps({ reading: 'transcript' }).html).not.toMatch(/Waiting for dictation|Loading the model/)
})

const reading = { current: 3, parts: [
  { startMs: 500, endMs: 624_000, name: 'Launch plan' }, { startMs: 625_000, endMs: 2_300_000 },
  { startMs: 2_301_000, endMs: 3_605_000 }, { startMs: 3_606_000, endMs: 4_000_000 },
] }

it('lists each stretch in order, including an unnamed completed part, then summary generation', () => {
  const { rows, current } = steps({ status: 'writing', reading })
  expect(rows).toEqual([
    '0:00 – 10:24 Launch plan · Read', '10:25 – 38:20 · Read', '38:21 – 1:00:05', '1:00:06 – 1:06:40 · Waiting', 'Writing the summary',
  ])
  expect(current).toEqual([rows[2]])
})

it('keeps all twelve ranges available while reading the last one', () => {
  const parts = Array.from({ length: 12 }, (_, i) => ({ startMs: i * 600_000, endMs: (i + 1) * 600_000 }))
  const { html, current } = steps({ status: 'writing', reading: { current: 12, parts } })
  expect(html).toContain('Part 12 of 12')
  expect(html.match(/ – /g)).toHaveLength(12)
  expect(html).toContain('0:00 – 10:00')
  expect(current).toEqual(['1:50:00 – 2:00:00'])
})

it('localizes the announcement without making the list a second live region', () => {
  setLanguage('fr')
  expect(steps({ reading: 'notes' }, false).label).toBe('Lecture de vos notes')
  expect(steps({ status: 'writing' }).label).toBe('Rédaction du résumé')
  const { html, label } = steps({ status: 'writing', reading })
  expect(label).toBe('Lecture de la transcription Partie 3 sur 4')
  expect(html).toContain('Rédaction du résumé')
  expect(html).toContain('aria-hidden="true">Partie 3 sur 4<')
  expect(html).not.toMatch(/aria-live|role="status"/)
})
