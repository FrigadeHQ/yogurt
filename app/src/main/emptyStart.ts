import type { DeleteResult } from './deleteMeeting'
import type { Meeting, Notes } from './store'
import type { RecordingStart, StopBy } from './meeting'

/** a recording stopped within this long of starting can be a start by mistake */
export const EMPTY_START_MS = 20_000

/** The person's own Stop buttons and shortcut. A call that ended has a card pointing at its note, an AI app holds the
 *  meeting it stopped, a recorder that gave up should stay visible, and quitting leaves no time to see the transcript through. */
const DISCARDING: ReadonlySet<StopBy> = new Set<StopBy>(['note', 'widget', 'menu', 'card', 'shortcut'])

export type EmptyStartFacts = {
  meeting: Pick<Meeting, 'state' | 'startedAt' | 'endedAt' | 'eventId' | 'titleSource' | 'keepAttendees' | 'attendees' | 'summaryTemplate' | 'transcriptionDeferred' | 'transcriptionPending' | 'trashedAt'>
  notes: Notes
  /** transcript lines, hidden ones too */
  segments: number
  /** questions asked about it */
  chats: number
  /** shared by link, a question mentions it, or typing in it is not saved yet */
  inUse: boolean
  /** the folders it is in */
  folders: string[]
}

/**
 * A start by mistake: stopped within EMPTY_START_MS, on no calendar event, with nothing said and nothing put in.
 * Every part must hold: anything recorded or entered keeps the note. So does a transcript not known to be whole.
 */
export function emptyStart(f: EmptyStartFacts): boolean {
  const { meeting: m, notes } = f
  if (m.state !== 'stopped' || m.endedAt == null || m.trashedAt != null) return false
  if (m.endedAt - m.startedAt > EMPTY_START_MS) return false
  if (m.eventId || m.titleSource !== 'generic' || m.keepAttendees || m.attendees.length || m.summaryTemplate) return false
  // still pending: the transcript is not known to be whole (no speech model, a failed or dropped chunk, read later from the audio)
  if (m.transcriptionDeferred || m.transcriptionPending) return false
  if (notes.mine.trim() || notes.enhanced?.trim() || notes.edited) return false
  return f.segments === 0 && f.chats === 0 && !f.inUse
}

/**
 * Leaves nothing behind for a recording started and stopped right away with nothing in it. Only a note that the
 * start itself made counts: a prepared note, one written first, or a resumed meeting is the person's already.
 */
export function createEmptyStarts(d: {
  /** its recording and transcript are final: every word heard is saved */
  settle: (id: string) => Promise<void>
  facts: (id: string) => EmptyStartFacts | undefined
  remove: (id: string) => Promise<DeleteResult | 'save-pending'>
  /** a live transcript of it is open: its words are being written down as they are said */
  live: (id: string) => boolean
  folders: (id: string) => string[]
}) {
  /** each note a start made, with the folders it was started in */
  const made = new Map<string, string>()
  const key = (folders: string[]) => [...folders].sort().join('\n')
  return {
    started(m: RecordingStart) { if (m.created) made.set(m.id, key(d.folders(m.id))); else made.delete(m.id) },
    /** true: the meeting is gone */
    async stopped(m: RecordingStart): Promise<boolean> {
      const startedIn = made.get(m.id)
      if (startedIn === undefined) return false
      made.delete(m.id)
      // no live transcript ran: no lines would say nothing about what the audio holds
      if (!d.live(m.id)) return false
      if (!m.stoppedBy || !DISCARDING.has(m.stoppedBy)) return false
      if (m.endedAt == null || m.endedAt - m.startedAt > EMPTY_START_MS || m.eventId) return false
      // words said just before Stop are still being written down: wait for them all
      await d.settle(m.id)
      const facts = d.facts(m.id)
      if (!facts || !emptyStart(facts) || key(facts.folders) !== startedIn) return false
      const r = await d.remove(m.id)
      if (r === 'deleted') console.info(`CALL empty start discarded meeting=${m.id} after_ms=${m.endedAt - m.startedAt}`)
      return r === 'deleted'
    },
  }
}
