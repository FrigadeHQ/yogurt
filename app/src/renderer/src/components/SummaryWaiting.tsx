import { t } from '../../../shared/i18n'
import { clock } from '../../../shared/transcript'
import type { SummaryStep } from '../summaryPresentation'
import { Check, Circle } from './Icons'

/** Words only. The tab and the toolbar already carry the spinner. */
export function SummaryWaiting({ step }: { step: SummaryStep }) {
  if (step.phase !== 'parts') return (
    <p data-testid="note-enhanced-waiting" className="text-[15px] text-muted" aria-hidden="true">{step.label}</p>
  )

  const { current, parts } = step.reading
  return <div data-testid="note-enhanced-waiting" className="summary-reading">
    <span className="summary-reading-count" aria-hidden="true">{step.count}</span>
    <ol data-compact={parts.length > 6}>
      {parts.map(({ startMs, endMs, name }, i) => {
        const done = i + 1 < current, active = i + 1 === current
        return <li key={i} aria-current={active ? 'step' : undefined}>
          <span className="summary-reading-marker">
            {done ? <Check size={14} strokeWidth={2.5} /> : active ? <Circle size={8} fill="currentColor" /> : <Circle size={10} />}
          </span>
          <bdi dir="ltr" className="tabular-nums whitespace-nowrap">{clock(startMs)} – {clock(endMs)}</bdi>
          {done && name && <bdi className="truncate text-ink" title={name}>{name}</bdi>}
          {done && <span className="sr-only"> · {t('Read')}</span>}
        </li>
      })}
    </ol>
  </div>
}
