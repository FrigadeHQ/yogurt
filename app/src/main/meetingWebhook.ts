import { createHash, createHmac } from 'node:crypto'
import { AUDIO_SPEAKER } from '../shared/audioUpload'
import type { Meeting, Segment, Store } from './store'

export type MeetingWebhookConfig = {
  id: string
  url: string
  secret: string
  includeTranscript: boolean
  enabledAt: number
}

type Candidate = {
  meeting_id: string
  seq: number
  config_id: string | null
  revision: string | null
  revision_sequence: number
  attempts: number
  retry_at: number | null
}
const eventType = 'meeting.transcript_ready'
const digest = (value: string) => createHash('sha256').update(value).digest('hex')

/** Keep remote requests encrypted; a local receiver can use plain HTTP on loopback. */
export function meetingWebhookUrl(value: string): string | undefined {
  if (value.length > 2048) return
  try {
    const url = new URL(value)
    if (url.username || url.password || url.hash) return
    if (url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) return url.href
  } catch { /* invalid address */ }
}

function snapshot(meeting: Meeting, lines: Segment[]) {
  const segments = lines.map(line => ({
    start_ms: line.startMs,
    end_ms: line.endMs,
    speaker: line.speaker === AUDIO_SPEAKER || line.track === 'me' ? null : line.speaker,
    is_me: line.track === 'me',
    text: line.text,
  }))
  // Notes and title changes alone do not create a new transcript revision.
  const revision = digest(JSON.stringify([meeting.startedAt, meeting.endedAt, meeting.language, segments]))
  return { revision, segments }
}

function delivery(meeting: Meeting, { revision, segments }: ReturnType<typeof snapshot>, sequence: number, includeTranscript: boolean) {
  const id = digest(JSON.stringify([eventType, meeting.id, sequence, revision]))
  const body = JSON.stringify({
    schema_version: 1, type: eventType, id, revision, revision_sequence: sequence,
    meeting: {
      id: meeting.id, title: meeting.title, language: meeting.language,
      started_at: new Date(meeting.startedAt).toISOString(), ended_at: new Date(meeting.endedAt!).toISOString(),
    },
    ...(includeTranscript ? { segments } : {}),
  })
  return { id, body }
}

export function createMeetingWebhook(d: {
  store: Pick<Store, 'db' | 'meeting' | 'segments' | 'notes'>
  config(): MeetingWebhookConfig | undefined
  openSecret(secret: string): string
  ready(id: string): boolean | Promise<boolean>
  fetch?: typeof fetch
  now?: () => number
}) {
  const { db } = d.store
  const now = d.now ?? Date.now
  const request = d.fetch ?? fetch
  db.exec(`CREATE TABLE IF NOT EXISTS meeting_webhook_deliveries (
    meeting_id TEXT PRIMARY KEY REFERENCES meetings(id) ON DELETE CASCADE,
    config_id TEXT NOT NULL, seen_seq INTEGER NOT NULL,
    revision TEXT NOT NULL, revision_sequence INTEGER NOT NULL, attempts INTEGER NOT NULL, retry_at INTEGER
  )`)
  // The same saved-meeting change log drives automatic Markdown export. Keeping
  // our acknowledgement beside it lets pending work survive app restarts.
  const pending = db.prepare(`
    SELECT m.id AS meeting_id, MAX(c.seq) AS seq, d.config_id, d.revision, d.retry_at,
      COALESCE(d.revision_sequence, 0) AS revision_sequence, COALESCE(d.attempts, 0) AS attempts
    FROM meetings m
    JOIN companion_changes c ON c.entity_id = m.id AND c.entity IN ('meeting', 'segments', 'notes')
    LEFT JOIN meeting_webhook_deliveries d ON d.meeting_id = m.id
    WHERE m.ended_at >= :enabledAt AND m.trashed_at IS NULL AND m.state = 'done'
      AND m.transcription_pending = 0 AND m.transcription_again = 0
      AND (m.transcription_state IS NULL OR m.transcription_state = 'done')
      AND EXISTS (SELECT 1 FROM notes n WHERE n.meeting_id = m.id AND n.enhanced IS NOT NULL)
      AND EXISTS (SELECT 1 FROM segments s WHERE s.meeting_id = m.id AND s.hidden = 0)
    GROUP BY m.id
    HAVING d.config_id IS NULL OR d.config_id != :configId OR
      ((d.retry_at IS NULL OR d.retry_at <= :now) AND (MAX(c.seq) > d.seen_seq OR d.retry_at IS NOT NULL))
    ORDER BY MAX(c.seq)
  `)
  const save = db.prepare(`
    INSERT INTO meeting_webhook_deliveries (meeting_id, config_id, seen_seq, revision, revision_sequence, attempts, retry_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (meeting_id) DO UPDATE SET
      config_id = excluded.config_id, seen_seq = excluded.seen_seq, revision = excluded.revision,
      revision_sequence = excluded.revision_sequence, attempts = excluded.attempts, retry_at = excluded.retry_at
  `)
  const failed = db.prepare(`
    SELECT 1 FROM meeting_webhook_deliveries d JOIN meetings m ON m.id = d.meeting_id
    WHERE d.config_id = ? AND d.attempts > 0 AND d.retry_at IS NOT NULL AND m.trashed_at IS NULL LIMIT 1
  `)
  let active: AbortController | undefined

  const configured = () => {
    const config = d.config()
    return config && meetingWebhookUrl(config.url) ? config : undefined
  }
  const stillCurrent = (config: MeetingWebhookConfig, signal: AbortSignal) =>
    !signal.aborted && d.config()?.id === config.id

  async function tick() {
    if (active) return
    const config = configured()
    if (!config) return
    const controller = new AbortController()
    active = controller
    try {
      const rows = pending.all({ configId: config.id, enabledAt: config.enabledAt, now: now() }) as Candidate[]
      for (const row of rows) {
        if (!stillCurrent(config, controller.signal)) return
        if (!await d.ready(row.meeting_id)) continue
        if (!stillCurrent(config, controller.signal)) return
        const meeting = d.store.meeting(row.meeting_id)
        if (!meeting || meeting.trashedAt != null || meeting.endedAt == null ||
            meeting.state !== 'done' || d.store.notes(meeting.id).enhanced == null ||
            meeting.transcriptionPending || meeting.transcriptionAgain ||
            (meeting.transcriptionState && meeting.transcriptionState !== 'done')) continue
        const lines = d.store.segments(meeting.id)
        if (!lines.length) continue
        const content = snapshot(meeting, lines)
        const sameRevision = row.revision === content.revision
        const sequence = sameRevision ? row.revision_sequence : row.revision_sequence + 1
        const sameDelivery = sameRevision && row.config_id === config.id
        if (sameDelivery && row.retry_at == null) {
          save.run(meeting.id, config.id, row.seq, content.revision, sequence, 0, null)
          continue
        }
        const event = delivery(meeting, content, sequence, config.includeTranscript)
        const attempts = sameDelivery ? row.attempts : 0
        // Reserve the revision before POST: the receiver may accept it even if
        // Yogurt exits before receiving the acknowledgement.
        save.run(meeting.id, config.id, row.seq, content.revision, sequence, attempts, now())
        try {
          const timestamp = String(Math.floor(now() / 1000))
          const signature = createHmac('sha256', d.openSecret(config.secret))
            .update(`${event.id}.${timestamp}.${event.body}`).digest('hex')
          const response = await request(config.url, {
            method: 'POST', body: event.body, redirect: 'error',
            signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]),
            headers: {
              'Content-Type': 'application/json',
              'X-Yogurt-Delivery': event.id,
              'X-Yogurt-Timestamp': timestamp,
              'X-Yogurt-Signature': `sha256=${signature}`,
            },
          })
          void response.body?.cancel().catch(() => {})
          if (!response.ok) throw new Error('Receiver did not accept the delivery')
          if (stillCurrent(config, controller.signal)) save.run(meeting.id, config.id, row.seq, content.revision, sequence, 0, null)
        } catch {
          if (stillCurrent(config, controller.signal)) {
            const retryAt = now() + Math.min(5_000 * 2 ** attempts, 300_000)
            save.run(meeting.id, config.id, row.seq, content.revision, sequence, attempts + 1, retryAt)
          }
        }
        // One network request per tick. A slow receiver can't hold up a batch.
        return
      }
    } finally {
      active = undefined
    }
  }

  return {
    tick,
    retrying: () => { const config = configured(); return !!config && !!failed.get(config.id) },
    stop: () => active?.abort(),
  }
}
