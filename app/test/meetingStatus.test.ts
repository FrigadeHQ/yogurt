import { expect, it } from 'vitest'
import { meetingStatus } from '../src/shared/meetingStatus'
import type { MeetingCard, NoteStatus } from '../src/shared/types'
import type { TranscriptionState } from '../src/shared/transcription'

const states: TranscriptionState[] = ['manual', 'preparing', 'queued', 'transcribing', 'waiting-model', 'waiting-recording', 'stopped', 'error', 'done']
const summaries: (NoteStatus | 'transcribing')[] = ['idle', 'transcribing', 'waiting', 'writing', 'done', 'failed', 'empty', 'stopped']
const status = (c: Partial<MeetingCard>) => meetingStatus({ state: 'done', ...c })

it.each(['preparing', 'queued', 'transcribing'] as const)('shows active transcription for %s before any summary state', transcriptionState => {
  for (const summaryStatus of summaries) expect(status({ transcriptionState, summaryStatus })).toEqual({ kind: 'working', label: 'Transcribing…', active: true })
})

it.each(['waiting-model', 'waiting-recording'] as const)('keeps %s still, ahead of any summary state', transcriptionState => {
  for (const summaryStatus of summaries) expect(status({ transcriptionState, summaryStatus })).toEqual({ kind: 'working', label: 'Waiting' })
})

it.each([false, true])('puts recording first, including paused=%s', paused => {
  for (const transcriptionState of states) for (const summaryStatus of summaries) {
    expect(status({ state: 'recording', paused: paused || undefined, transcriptionState, summaryStatus })).toEqual({ kind: 'live', label: paused ? 'Paused' : 'Recording' })
  }
})

it.each(['waiting', 'writing'] as const)('shows summary %s before transcription attention states', summaryStatus => {
  for (const transcriptionState of [undefined, 'done', 'manual', 'stopped', 'error'] as const) {
    expect(status({ transcriptionState, summaryStatus })).toEqual({ kind: 'working', label: 'Summarizing…', active: true })
  }
})

it.each([['manual', 'Not transcribed'], ['stopped', 'Stopped'], ['error', "Couldn't transcribe"]] as const)('shows %s before a failed summary', (transcriptionState, label) => {
  for (const summaryStatus of [undefined, 'failed'] as const) expect(status({ transcriptionState, summaryStatus })).toEqual({ kind: 'needs-you', label })
})

it('shows a failed summary only when no higher-priority status applies', () => {
  expect(status({ summaryStatus: 'failed' })).toEqual({ kind: 'needs-you', label: "Couldn't summarize" })
})

it('shows post-recording transcription until the notes pipeline is ready to summarize', () => {
  expect(status({ summaryStatus: 'transcribing' })).toEqual({ kind: 'working', label: 'Transcribing…', active: true })
  expect(status({ summaryStatus: 'waiting' })).toEqual({ kind: 'working', label: 'Summarizing…', active: true })
  expect(status({ summaryStatus: 'done' })).toBeUndefined()
})

it('omits the trailing status on normal, prepared, empty and stopped-summary rows', () => {
  for (const state of ['done', 'stopped', 'prepared'] as const) for (const summaryStatus of [undefined, 'idle', 'done', 'empty', 'stopped'] as const) {
    expect(status({ state, summaryStatus })).toBeUndefined()
    expect(status({ state, summaryStatus, transcriptionState: 'done' })).toBeUndefined()
  }
})
