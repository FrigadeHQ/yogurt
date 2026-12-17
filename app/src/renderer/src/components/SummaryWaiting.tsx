import type { ReactNode } from 'react'
import { t } from '../../../shared/i18n'
import { clock } from '../../../shared/transcript'
import type { NoteView } from '../../../shared/types'
import { summaryHold } from '../summaryPresentation'
import { Check, Circle, FileText, Loader } from './Icons'

type Input = 'transcript' | 'notes'
const readingLabel = (input: Input) => input === 'notes' ? t('Reading your notes') : t('Reading the transcript')

/** The same announcement lasts through the first visible words and the rest of the stream. */
export function summaryStep(notes: Pick<NoteView, 'status' | 'step' | 'held' | 'reading' | 'draft'>) {
  if (notes.status === 'waiting' && notes.step === 'loading') return { phase: 'loading', label: t('Loading the model…') } as const
  const hold = summaryHold(notes)
  if (hold) return { phase: 'waiting', label: hold } as const
  const reading = notes.draft ? undefined : notes.reading
  if (reading) {
    if (typeof reading === 'object' && reading.parts.length > 1) {
      const count = t('Part {part} of {of}', { part: reading.current, of: reading.parts.length })
      return { phase: 'parts', label: `${t('Reading the transcript')} ${count}`, count, reading } as const
    }
    return { phase: 'reading', label: readingLabel(typeof reading === 'object' ? 'transcript' : reading) } as const
  }
  if (notes.status === 'waiting') return { phase: 'waiting', label: t('Waiting') } as const
  return { phase: 'writing', label: t('Writing the summary') } as const
}

const markers = {
  read: <Check size={14} strokeWidth={2.5} />,
  active: <Loader size={16} />,
  held: <Circle size={6} fill="currentColor" />,
  pending: <Circle size={10} />,
  summary: <FileText size={16} />,
}

function Step({ state, children }: { state: keyof typeof markers; children: ReactNode }) {
  return <li aria-current={state === 'active' || state === 'held' ? 'step' : undefined}>
    <span className="summary-reading-marker">{markers[state]}</span>
    {children}
    {state === 'read' && <span className="sr-only"> · {t('Read')}</span>}
    {state === 'pending' && <span className="sr-only"> · {t('Waiting')}</span>}
  </li>
}

export function SummaryWaiting({ step, input }: { step: ReturnType<typeof summaryStep>; input?: Input }) {
  const { phase, label } = step
  const writing = phase === 'writing'
  const read = phase === 'reading' ? label : input && readingLabel(input)
  return <div data-testid="note-enhanced-waiting" className="summary-reading">
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <h2 className="text-[15px] font-semibold">{phase === 'parts' ? t('Reading the transcript') : t('Summarizing')}</h2>
      {phase === 'parts' && <span className="summary-reading-count" aria-hidden="true">{step.count}</span>}
    </div>
    <ol data-compact={phase === 'parts' && step.reading.parts.length > 6}>
      {(phase === 'waiting' || phase === 'loading') && <Step state={phase === 'waiting' ? 'held' : 'active'}>
        <span className="col-span-2">{label}</span>
      </Step>}
      {phase === 'parts' ? step.reading.parts.map(({ startMs, endMs, name }, i) => {
        const done = i + 1 < step.reading.current
        return <Step key={i} state={done ? 'read' : i + 1 === step.reading.current ? 'active' : 'pending'}>
          <bdi dir="ltr" className="tabular-nums whitespace-nowrap">{clock(startMs)} – {clock(endMs)}</bdi>
          {done && name && <bdi className="truncate text-ink" title={name}>{name}</bdi>}
        </Step>
      }) : read && <Step state={writing ? 'read' : phase === 'reading' ? 'active' : 'pending'}>
        <span className="col-span-2">{read}</span>
      </Step>}
      <Step state={writing ? 'active' : 'summary'}>
        <span className="col-span-2">{t('Writing the summary')}</span>
      </Step>
    </ol>
  </div>
}
