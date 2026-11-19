import { ActionTooltip } from './ActionTooltip'
import { AudioLines, Loader } from './Icons'
import { InlineError } from './InlineError'
import { language, t } from '../../../shared/i18n'
import { transcriptionLabel, type TranscriptionState } from '../../../shared/transcription'
import { SwapText } from './Swap'
import { useSwapGuard } from '../useSwapGuard'

/** Without onStop it only says so: the transcript being finished after Stop has nothing to stop (notes step 'transcribing') */
export function TranscriptionControl({state,onStop,summarizing=false,arriving=false,leaving=false}:{state?:TranscriptionState;onStop?:()=>void;summarizing?:boolean;arriving?:boolean;leaving?:boolean}) {
  const guard = useSwapGuard(summarizing ? 'summarizing' : 'transcribing')
  if(!onStop)return <span role="status" data-testid="transcription-status" className="ghost-btn note-resume-action pointer-events-none">
    <Loader className="flex-none" size={14} />
    <SwapText text={t('Transcribing…')}/>
  </span>
  const title=summarizing?t('Stop summarizing'):state==='preparing'?t('Cancel'):t('Stop transcription')
  return <ActionTooltip visibleText=".swap-text"><button {...guard} className="ghost-btn note-resume-action meeting-status" data-processing="true" aria-busy="true" data-arriving={arriving || undefined} data-leaving={leaving || undefined} inert={leaving || undefined} aria-hidden={leaving || undefined} data-testid={summarizing?'summary-stop':'transcription-stop'} aria-label={title} onClick={onStop}>
    {state !== 'preparing' && <span className="meeting-progress" aria-hidden="true">
      <Loader size={14} />
      <span className="swap-text">{summarizing ? t('Summarizing') : t('Transcribing')}</span>
    </span>}
    <span className="meeting-stop" aria-hidden="true">
      <span className="summary-stop-square" />
      <span className="swap-text">{state === 'preparing' ? t('Cancel') : t('Stop')}</span>
    </span>
  </button></ActionTooltip>
}

export type TranscriptNotice =
  | { kind: 'after-call' }
  | { kind: 'manual-call' }
  | { kind: 'waiting'; state: 'waiting-model' | 'waiting-recording' }
  | { kind: 'transcribe'; state: 'manual' | 'stopped' | 'error'; run: () => void; disabled: boolean }
  | { kind: 'upload'; run: () => void }
  /** a retention rule deleted the transcript, at this time */
  | { kind: 'deleted'; at: number }

export function transcriptionNotice(state: TranscriptionState | null | undefined, run: () => void, disabled: boolean): TranscriptNotice | undefined {
  if (state === 'waiting-model' || state === 'waiting-recording') return { kind: 'waiting', state }
  // only where the person has to act: with no job state the live transcript is still being finished, or a cut-off one
  // is picked up again at launch, so Yogurt is on it
  if (state === 'manual' || state === 'stopped' || state === 'error') return { kind: 'transcribe', state, run, disabled }
}

/** what the Transcript tab of a note says about its transcription, if anything */
export function noteTranscriptNotice(m: { transcriptDeletedAt?: number | null; transcriptionState?: TranscriptionState | null; transcriptionPending?: boolean; transcriptionDeferred?: boolean; stopSavePending?: boolean },
  o: { recording: boolean; hasAudio: boolean; hasTranscript: boolean; run: () => void; upload: () => void }): TranscriptNotice | undefined {
  if (o.recording && m.transcriptionDeferred && m.transcriptionPending) return { kind: m.transcriptionState === 'manual' ? 'manual-call' : 'after-call' }
  if (m.transcriptDeletedAt != null) return { kind: 'deleted', at: m.transcriptDeletedAt }
  if (o.hasAudio && (m.transcriptionPending || !o.hasTranscript) || m.transcriptionState === 'waiting-model' || m.transcriptionState === 'waiting-recording')
    return transcriptionNotice(m.transcriptionState, o.run, o.recording || !!m.stopSavePending)
  if (!o.hasAudio && m.transcriptionState === 'error') return { kind: 'upload', run: o.upload }
}

export function TranscriptionNotice({ notice, centered, hasLines }: { notice: TranscriptNotice; centered: boolean; hasLines: boolean }) {
  if (notice.kind === 'manual-call' || notice.kind === 'after-call' || notice.kind === 'waiting') return <p role="status" className={centered ? undefined : 'transcription-notice text-xs text-muted'}>{notice.kind === 'manual-call' ? t('You can transcribe this call when you are ready.') : notice.kind === 'after-call' ? t('Yogurt will transcribe this call after you stop recording.') : transcriptionLabel(notice.state)}</p>
  if (notice.kind === 'deleted') return <p data-testid="transcript-deleted" role="status" className={centered ? undefined : 'transcription-notice text-xs text-muted'}>
    {t('The transcript was deleted on {date}, as set in Settings.', { date: new Date(notice.at).toLocaleDateString(language(), { dateStyle: 'long' }) })}
  </p>

  const upload = notice.kind === 'upload'
  const message = upload ? t("Yogurt couldn't read this audio file.") : notice.state === 'manual' ? t('You can transcribe this call when you are ready.') : transcriptionLabel(notice.state)
  const label = upload ? t('Upload a file') : notice.state === 'error' ? t('Try again') : notice.state === 'stopped' && hasLines ? t('Continue transcription') : t('Transcribe')
  const button = <button type="button" data-testid={upload ? undefined : 'transcription-continue'} disabled={!upload && notice.disabled} onClick={notice.run}
    className={centered || upload ? `workspace-button${!upload && notice.state === 'manual' ? ' primary' : ''}` : 'summary-generate flex items-center gap-2.5 rounded-xl px-3 py-2 text-start text-sm whitespace-nowrap text-ink hover:bg-[var(--line)] focus-visible:bg-[var(--line)] disabled:opacity-50'}>
    {!centered && !upload && <AudioLines size={15} className="text-muted" aria-hidden="true" />}{label}
  </button>

  if (upload && !centered) return <InlineError testId="upload-preparation-failed"><span>{message}</span>{button}</InlineError>
  return <div data-testid={upload ? 'upload-preparation-failed' : 'transcription-notice'} data-state={upload ? 'failed' : undefined} role={upload ? 'alert' : undefined}
    className={centered ? 'transcript-empty-notice' : 'summary-stopped transcription-notice'}>
    {message && <p role={upload ? undefined : 'status'}>{message}</p>}
    {button}
  </div>
}
