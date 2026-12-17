import type { NoteView, SetupState } from '../../shared/types'
import { t } from '../../shared/i18n'

/** A queued summary is not running while its transcript or model is unavailable. */
export function summaryActivity(notes?: Pick<NoteView, 'status' | 'step'>, setup?: Pick<SetupState, 'notesDownloading' | 'notesError'>) {
  if (notes?.status === 'writing') return 'summarizing'
  if (notes?.status !== 'waiting') return null
  if (notes.step === 'transcribing') return 'transcribing'
  if (setup?.notesError) return 'model-error'
  if (setup?.notesDownloading) return 'model-download'
  if (notes.step === 'loading') return 'model-wait'
  return 'summarizing'
}

export function summaryActivityLabel(activity: ReturnType<typeof summaryActivity>): string | undefined {
  switch (activity) {
    case 'summarizing': return t('Summarizing…')
    case 'transcribing': return t('Transcribing…')
    case 'model-error': return t('AI download stopped')
    case 'model-download': return t('Waiting for Yogurt AI to download')
    case 'model-wait': return t('Preparing…')
    default: return undefined
  }
}

/** Why a waiting note stands still for now, for its hover text. Nothing once its work goes on. */
export function summaryHold(notes?: Pick<NoteView, 'status' | 'held'>): string | undefined {
  return notes?.status === 'waiting' && notes.held === 'dictation' ? t('Waiting for dictation to finish') : undefined
}

/** While generating, both first summaries and replacements use the same steps and stream. */
export function summaryPresentation(notes: Pick<NoteView, 'status' | 'enhanced' | 'draft'>, transcribing = false) {
  if (transcribing) return notes.enhanced?.trim() ? 'saved' : 'hidden'
  if (notes.status === 'waiting') return 'waiting'
  if (notes.status === 'writing') return notes.draft ? 'streaming' : 'waiting'
  if (notes.enhanced != null) return 'saved'
  if (notes.status === 'failed') return 'failed'
  if (notes.status === 'empty') return 'empty'
  if (notes.status === 'stopped') return 'stopped'
  return 'saved'
}
