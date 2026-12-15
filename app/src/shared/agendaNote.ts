import type { AgendaEvent, MeetingCard } from './types'
import { matchesEvent } from './calendarIdentity'

export const resumesNote = (note: AgendaEvent['note']): boolean => note?.source !== 'audio-file' && (note?.state === 'stopped' || note?.state === 'done')

/** How long after recording ends the main Record button offers Resume instead of New recording. */
export const RESUME_WINDOW_MS = 10 * 60_000

export type ResumeOffer = { id: string; title: string }

/** The newest recovered recording still inside the resume window, for the startup Resume recording toast (#394). */
export function pickResumeOffer(meetings: ReadonlyArray<{ id: string; title: string; endedAt: number | null; trashedAt?: number }>, now: number): ResumeOffer | null {
  for (const m of meetings) {
    if (m.trashedAt == null && m.endedAt != null && now < m.endedAt + RESUME_WINDOW_MS) return { id: m.id, title: m.title }
  }
  return null
}

export function agendaNoteAction(event: AgendaEvent, recording: Pick<MeetingCard, 'id' | 'eventId' | 'state'> | undefined, now: number): 'start' | 'open' | 'prepare' | null {
  const note = recording && matchesEvent(event, recording.eventId) ? recording : event.note
  if (!recording && (!note || note.state === 'prepared') && event.start <= now && event.end > now) return 'start'
  return note ? 'open' : 'prepare'
}

export const DAY_MS = 86_400_000
export function unusedPreparedNote(p: { state: string; eventEnd: number | null; openedAt: number | null; mine: string; enhanced: string | null; segments: number; userEdited: boolean }, now: number): boolean {
  return p.state === 'prepared' && p.eventEnd !== null && p.eventEnd < now - DAY_MS && p.openedAt !== null && p.openedAt < now - DAY_MS
    && !p.mine && !p.enhanced && !p.segments && !p.userEdited
}
