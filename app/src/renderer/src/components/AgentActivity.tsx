import { ThinkingDots } from './ThinkingDots'
import { useThinkingWord } from '../useThinkingWord'
import { useEffect, useState } from 'react'
import { stepText, STEP_EVERY_MS } from '../../../shared/agentAskStep'
import { agentStepText, type AgentStep } from '../../../shared/askAgent'
import type { ConversationTurn, LibrarySource } from '../../../shared/types'
import { language, moreItems, t } from '../../../shared/i18n'
import { ChevronRight, FileText } from './Icons'

type OpenSource = (source: LibrarySource) => void
const duration = (ms: number) => new Intl.NumberFormat(language(), { style: 'unit', unit: 'second', unitDisplay: 'short', maximumFractionDigits: 1 }).format(ms / 1000)

// Only a successful summary or transcript read counts. A search can list meetings we never opened.
function finishedActivity(steps: AgentStep[]) {
  const read = new Map<string, string>()
  let result: AgentStep | undefined
  for (const step of steps) {
    if (step.call && step.call.status !== 'done') continue
    if ('count' in step) result = step
    if (step.kind !== 'summary' && step.kind !== 'transcript') continue
    if (step.meetings?.length) {
      for (const meeting of step.meetings) read.set(meeting.meetingId, meeting.title)
    } else read.set(`title:${step.title}`, step.title) // older saved reads have only a title
  }
  if (read.size) {
    const title = read.values().next().value?.trim() || t('Untitled meeting')
    return read.size > 1 ? t('Read {title} {others}', { title, others: moreItems(read.size - 1) }) : t('Read {title}', { title })
  }
  const last = result ?? steps.at(-1)
  return last ? agentStepText(last) : t('Meeting activity')
}

const chipLimit = 3

// Prefer chips on search results. A meeting beyond the visible results still needs a link on its first read.
function redundantReadChips(steps: AgentStep[]) {
  const linked = new Set<string>()
  const reads = steps.map(step => {
    const meetings = step.meetings ?? []
    if ('title' in step && meetings.length === 1 && step.title && step.title === meetings[0].title
      && step.call?.status !== 'error' && step.call?.status !== 'cancelled') return meetings[0].meetingId
    for (const meeting of meetings.slice(0, chipLimit)) linked.add(meeting.meetingId)
  })
  return reads.map(id => {
    if (!id) return false
    if (linked.has(id)) return true
    linked.add(id)
    return false
  })
}

export function AgentToolCall({ step, onSource, live, hideChip }: { step: AgentStep; onSource: OpenSource; live: boolean; hideChip?: boolean }) {
  const status = step.call?.status ?? (step.kind === 'failed' ? 'error' : 'done')
  const meetings = step.meetings ?? []
  const shown = hideChip ? [] : meetings.slice(0, chipLimit)
  const count = 'count' in step ? Math.max(meetings.length, step.count) : meetings.length
  return <li className="agent-call" data-state={status}>
    <p className={live && status === 'running' ? 'chat-step' : undefined}>{agentStepText(step)}</p>
    {!!shown.length && <div className="agent-meetings">{shown.map(meeting => <button key={meeting.meetingId} type="button" className="agent-meeting" title={meeting.title || t('Untitled meeting')} onClick={() => onSource({ ...meeting, n: 0, atMs: null })}>
      <FileText size={13} /><span>{meeting.title || t('Untitled meeting')}</span>
      <time dateTime={new Date(meeting.startedAt).toISOString()}>{new Intl.DateTimeFormat(language(), { year: 'numeric', month: 'short', day: 'numeric' }).format(meeting.startedAt)}</time>
    </button>)}{count > shown.length && <span>{moreItems(count - shown.length)}</span>}</div>}
  </li>
}

export function AskActionCard({ id, turn }: { id: string; turn: ConversationTurn }) {
  const action = turn.steps?.find(s => s.action)?.action
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  if (!action) return null
  const undo = async () => {
    setBusy(true); setFailed(false)
    try { await window.yogurt.conversations.undoAction(id, turn.id) }
    catch { setFailed(true) }
    finally { setBusy(false) }
  }
  // After Undo the card reads the other way round: the title the meeting has now comes last.
  const before = action.before.title || t('Untitled meeting')
  const [from, to] = action.undone ? [action.title, before] : [before, action.title]
  return <div className="flex items-center gap-3 rounded-lg border border-line bg-card px-3 py-2 text-[13px]">
    <div className="min-w-0 flex-1 [overflow-wrap:anywhere]" role="status">
      <p className="text-xs text-muted">{action.undone ? t('Rename undone.') : t('Renamed meeting.')}</p>
      <bdi className="text-muted">{from}</bdi> <span aria-hidden="true" className="inline-block rtl:rotate-180">→</span> <bdi>{to}</bdi>
      {failed && turn.canUndo && <p className="text-danger">{t("Yogurt couldn't make that change. Try again.")}</p>}
    </div>
    {turn.canUndo && <button type="button" className="workspace-button" disabled={busy} onClick={undo}>{t('Undo')}</button>}
  </div>
}

/** One native disclosure per answer keeps explicit expansion and keyboard focus through streaming updates. */
export function AgentActivity({ turn, onSource, answerVisible = !!turn.answer }: { turn: ConversationTurn; onSource: OpenSource; answerVisible?: boolean }) {
  const steps = turn.steps ?? []
  const running = turn.status === 'answering'
  const [clock, setClock] = useState(() => Date.now())
  useEffect(() => {
    if (!running) return
    setClock(Date.now())
    const timer = setInterval(() => setClock(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [running, turn.id, turn.startedAt])
  const elapsed = running ? Math.max(0, clock - (turn.startedAt ?? clock)) : steps[0]?.runDurationMs
  const current = steps.at(-1)
  const active = running && current?.call?.status === 'running'
  const thinking = useThinkingWord(`${turn.id}/${turn.startedAt ?? ''}`, running && !turn.answer && !active && (!!steps.length || !turn.step || turn.step.kind === 'thinking'))
  const tick = Math.floor((elapsed ?? 0) / STEP_EVERY_MS)
  const label = turn.status === 'failed' ? t("Yogurt couldn't answer that.") : turn.status === 'stopped' ? t('Stopped')
    : !running ? finishedActivity(steps) : turn.answer ? t('Writing the answer…')
      : active ? agentStepText(current!) : steps.length || !turn.step || turn.step.kind === 'thinking' ? thinking : stepText(turn.step, tick)
  const dots = running && !answerVisible && <ThinkingDots />
  const time = elapsed !== undefined && <span className="agent-duration" aria-hidden={running || undefined}>{!running && ' · '}{duration(running ? Math.floor(elapsed / 1000) * 1000 : elapsed)}</span>
  if (!steps.length) return running ? <p className="chat-progress">{dots}<span data-testid="chat-step" className="chat-step" role="status">{label}</span>{time}</p> : null
  const hideChip = redundantReadChips(steps)
  return <div className="agent-activity">
    <span className="sr-only" role="status">{label}{!running && elapsed !== undefined ? ` · ${duration(elapsed)}` : ''}</span>
    <details className="agent-timeline">
      <summary><ChevronRight size={12} className="agent-chevron" />{dots}<span className={running ? 'chat-step' : undefined}>{label}</span>{time}</summary>
      <ol>{steps.map((step, i) => <AgentToolCall key={step.call ? `call-${step.call.id}` : `step-${i}`} step={step} onSource={onSource} live={!!active && step === current} hideChip={hideChip[i]} />)}</ol>
    </details>
  </div>
}
