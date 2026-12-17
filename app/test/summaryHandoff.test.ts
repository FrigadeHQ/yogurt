import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { Enhanced } from '../src/renderer/src/screens/Note'
import { summaryPresentation } from '../src/renderer/src/summaryPresentation'
import { PageUndo } from '../src/renderer/src/pageUndo'
import type { NoteView, SetupState } from '../src/shared/types'

vi.mock('../src/renderer/src/components/Editor', () => ({ Editor: ({ markdown }: { markdown: string }) => markdown }))
vi.mock('../src/renderer/src/useSmoothText', () => ({ useSmoothText: (text: string) => text }))

function render(patch: Partial<NoteView>, setup?: SetupState) {
  const notes: NoteView = { meetingId: 'meeting', status: 'waiting', enhanced: 'Previous summary', draft: '', mine: '', edited: false, peopleChanged: false, ...patch }
  return renderToStaticMarkup(createElement(Enhanced, {
    notes, setup, presentation: summaryPresentation(notes), hasTranscript: true,
    pageUndo: { history: new PageUndo(), field: 'enhanced', reveal() {} },
    onChange() {}, onBlur() {}, onRetry() {},
  }))
}

it.each([null, 'Previous summary'])('has one polite status from the queue through the stream (previous %j)', enhanced => {
  function announced(patch: Partial<NoteView>) {
    const html = render({ enhanced, ...patch })
    expect(html).not.toContain('Previous summary')
    expect(html.match(/aria-live="polite"|role="status"/g)).toHaveLength(1)
    return html.match(/aria-live="polite" aria-atomic="true">([^<]*)</)?.[1]
  }
  expect(announced({})).toBe('Waiting')
  expect(announced({ held: 'dictation' })).toBe('Waiting for dictation to finish')
  expect(announced({ step: 'loading' })).toBe('Loading the model…')
  expect(announced({ reading: 'transcript' })).toBe('Reading the transcript')
  const parts = [{ startMs: 0, endMs: 60000 }, { startMs: 61000, endMs: 120000 }]
  for (const current of [1, 2]) {
    expect(announced({ status: 'writing', reading: { current, parts } })).toBe(`Reading the transcript Part ${current} of 2`)
  }
  for (const draft of ['## ', '## Release', '## Release plan']) {
    expect(announced({ status: 'writing', draft })).toBe('Writing the summary')
  }
})

it.each([null, 'Previous summary'])('swaps at the first visible content (previous %j)', enhanced => {
  const writing = (draft: string) => render({ enhanced, status: 'writing', draft })
  expect(writing('## ')).toContain('note-enhanced-waiting')
  const stream = writing('## 🚀')
  expect(stream).toContain('🚀')
  expect(stream).not.toMatch(/note-enhanced-waiting|<ol|Previous summary/)
})

it('keeps a private revision off the page until the revised summary is saved', () => {
  const waiting = render({ status: 'writing' })
  expect(waiting).toContain('note-enhanced-waiting')
  expect(waiting).not.toContain('Previous summary')
  const done = render({ status: 'done', enhanced: 'Revised summary' })
  expect(done).toContain('Revised summary')
  expect(done).not.toContain('note-enhanced-waiting')
})

it('gives download progress and recovery precedence over steps and the old editor', () => {
  const ready = { phase: 'ready', fraction: 1 } as const
  const error = render({ step: 'loading' }, { ...ready, notesError: 'Offline' })
  expect(error).toContain('Offline')
  expect(error).toContain('Retry download')
  const download = render({ step: 'loading' }, { ...ready, notesDownloading: true, notesFraction: .4 })
  expect(download).toContain('role="status">Waiting for Yogurt AI to download</span>')
  expect(download).toContain('40%')
  for (const html of [error, download]) {
    expect(html).not.toMatch(/Previous summary|note-enhanced-waiting/)
    expect(html.match(/aria-live="polite"|role="status"/g)).toHaveLength(1)
  }
})
