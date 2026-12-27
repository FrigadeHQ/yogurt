import { t } from './i18n'
import { transcriptionBusy } from './transcription'
import type { MeetingCard } from './types'

type Status = { kind: 'live' | 'working' | 'needs-you'; label: string; active?: true; /** what a still status waits for, shown on hover */ reason?: string }

/** Only the highest-priority status is shown at the end of a meeting row. */
export function meetingStatus(c: Pick<MeetingCard, 'state' | 'paused' | 'transcriptionState' | 'summaryStatus' | 'summaryHeld'>): Status | undefined {
  if (c.state === 'recording') return { kind: 'live', label: c.paused ? t('Paused') : t('Recording') }
  const state = c.transcriptionState
  if (state === 'waiting-model' || state === 'waiting-recording') return { kind: 'working', label: t('Waiting') }
  if (transcriptionBusy(state)) return { kind: 'working', label: t('Transcribing'), active: true }
  // the speakers or the summary wait while the person dictates: still, until that work goes on
  if (c.summaryHeld === 'dictation' && (c.summaryStatus === 'transcribing' || c.summaryStatus === 'waiting')) return { kind: 'working', label: t('Waiting'), reason: t('Waiting for dictation to finish') }
  if (c.summaryStatus === 'transcribing') return { kind: 'working', label: t('Transcribing'), active: true }
  if (c.summaryStatus === 'waiting' || c.summaryStatus === 'writing') return { kind: 'working', label: t('Summarizing'), active: true }
  if (state === 'manual') return { kind: 'needs-you', label: t('Not transcribed') }
  if (state === 'stopped') return { kind: 'needs-you', label: t('Stopped') }
  if (state === 'error') return { kind: 'needs-you', label: t("Couldn't transcribe") }
  if (c.summaryStatus === 'failed') return { kind: 'needs-you', label: t("Couldn't summarize") }
}
