import { t } from '../../../shared/i18n'
import { clock } from '../../../shared/transcript'
import type { SummaryStep } from '../summaryPresentation'
import { Check, Circle, Loader } from './Icons'

export function SummaryWaiting({ step }: { step: SummaryStep }) {
  if (step.phase !== 'parts') return (
    <p data-testid="note-enhanced-waiting" className="flex items-center gap-2 text-[15px] text-muted" aria-hidden="true">
      {step.phase === 'held'
        ? <span className="grid size-4 shrink-0 place-items-center"><Circle size={6} fill="currentColor" /></span>
        : <Loader size={16} className="shrink-0" />}
      {step.label}
    </p>
  )

  const { current, parts } = step.reading
  return <div data-testid="note-enhanced-waiting" className="summary-reading">
    <span className="summary-reading-count" aria-hidden="true">{step.count}</span>
    <ol data-compact={parts.length > 6}>
      {parts.map(({ startMs, endMs, name }, i) => {
        const done = i + 1 < current, active = i + 1 === current
        return <li key={i} aria-current={active ? 'step' : undefined}>
          <span className="summary-reading-marker">
            {done ? <Check size={14} strokeWidth={2.5} /> : active ? <Loader size={16} /> : <Circle size={10} />}
          </span>
          <bdi dir="ltr" className="tabular-nums whitespace-nowrap">{clock(startMs)} – {clock(endMs)}</bdi>
          {done && name && <bdi className="truncate text-ink" title={name}>{name}</bdi>}
          {done && <span className="sr-only"> · {t('Read')}</span>}
        </li>
      })}
    </ol>
  </div>
}
