import { t } from '../../../shared/i18n'
import { clock } from '../../../shared/transcript'
import type { SummaryReading } from '../../../shared/types'
import { summaryActivityLabel } from '../summaryPresentation'
import { Check, Circle, FileText, Loader } from './Icons'

function ReadingSteps({ reading, progress }: { reading: SummaryReading; progress: string }) {
  const { current, parts } = reading
  return <div className="summary-reading">
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <h2 className="text-[15px] font-semibold">{t('Reading the transcript')}</h2>
      <span className="summary-reading-count" aria-hidden="true">{progress}</span>
    </div>
    <ol data-compact={parts.length > 6}>
      {parts.map(({ startMs, endMs, name }, i) => {
        const done = i + 1 < current, active = i + 1 === current
        return <li key={i} aria-current={active ? 'step' : undefined}>
          <span className="summary-reading-marker">
            {done ? <Check size={14} strokeWidth={2.5} /> : active ? <Loader size={16} /> : <Circle size={10} />}
            {!active && <span className="sr-only">{done ? t('Read') : t('Waiting')} </span>}
          </span>
          <bdi dir="ltr" className="tabular-nums whitespace-nowrap">{clock(startMs)} – {clock(endMs)}</bdi>
          {done && name && <bdi className="truncate text-ink" title={name}>{name}</bdi>}
        </li>
      })}
      <li>
        <FileText size={16} />
        <span className="col-span-2">{t('Generate summary')}</span>
      </li>
    </ol>
  </div>
}

export function SummaryWaiting({ reading, outline = true, hold }: { reading?: SummaryReading; outline?: boolean; /** why it stands still for now */ hold?: string }) {
  const progress = reading ? t('Part {part} of {of}', { part: reading.current, of: reading.parts.length }) : ''
  const label = hold ?? summaryActivityLabel('summarizing')
  return <div data-testid="note-enhanced-waiting" className="summary-waiting">
    <span className="sr-only" aria-live="polite" aria-atomic="true">{progress ? `${label} ${progress}` : label}</span>
    {reading && reading.parts.length > 1 ? <ReadingSteps reading={reading} progress={progress} /> : outline && <div className="summary-outline" aria-hidden="true">
      {[0, 1].map(block => <div key={block} className="summary-outline-block">
        <div className="summary-outline-bar summary-outline-heading" />
        {[0, 1].map(bullet => <div key={bullet} className="summary-outline-bullet">
          <div className="summary-outline-bar" />
        </div>)}
      </div>)}
    </div>}
  </div>
}
