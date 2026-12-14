import { t } from './i18n'
import type { MeetingCard } from './types'

type Status = { kind: 'live' | 'working' | 'needs-you'; label: string; active?: true }

/** The trailing slot shows only the highest-priority status; otherwise it keeps the time. */
export function meetingStatus(c: Pick<MeetingCard, 'state' | 'paused' | 'transcriptionState' | 'summaryStatus'>): Status | undefined {
  if (c.state === 'recording') return { kind: 'live', label: c.paused ? t('Paused') : t('Recording') }
  const state = c.transcriptionState
  if (state === 'preparing' || state === 'queued' || state === 'transcribing') return { kind: 'working', label: t('Transcribing…'), active: true }
  if (state === 'waiting-model' || state === 'waiting-recording') return { kind: 'working', label: t('Waiting') }
  if (c.summaryStatus === 'transcribing') return { kind: 'working', label: t('Transcribing…'), active: true }
  if (c.summaryStatus === 'waiting' || c.summaryStatus === 'writing') return { kind: 'working', label: t('Summarizing…'), active: true }
  if (state === 'manual') return { kind: 'needs-you', label: t('Not transcribed') }
  if (state === 'stopped') return { kind: 'needs-you', label: t('Stopped') }
  if (state === 'error') return { kind: 'needs-you', label: t("Couldn't transcribe") }
  if (c.summaryStatus === 'failed') return { kind: 'needs-you', label: t("Couldn't summarize") }
}
