import { createHmac } from 'node:crypto'
import { createServer } from 'node:http'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMeetingWebhook, meetingWebhookUrl, type MeetingWebhookConfig } from '../src/main/meetingWebhook'
import { openStore, type Meeting, type Store } from '../src/main/store'

const enabledAt = Date.parse('2026-11-28T13:00:00Z')
const signingSecret = 'test-signing-secret-for-yogurt'
let store: Store
let config: MeetingWebhookConfig | undefined
let now: number

beforeEach(() => {
  store = openStore(':memory:')
  config = { id: 'destination', url: 'https://example.test/meetings', enabledAt, secret: 'sealed', includeTranscript: false }
  now = enabledAt + 65_000
})
afterEach(() => store.close())

function record(overrides: Partial<Meeting> = {}, withLines = true, withSummary = true) {
  const { transcriptionAgain, transcriptionState, ...fields } = overrides
  const meeting = store.createMeeting({
    title: 'Sample planning meeting',
    startedAt: enabledAt + 1, endedAt: enabledAt + 60_000, eventId: null,
    app: 'Meet', attendees: [{ name: 'Ana', email: 'ana@example.test' }], state: 'done', ...fields,
  })
  store.updateMeeting(meeting.id, { transcriptionAgain, transcriptionState })
  if (withLines) store.addSegments([
    { meetingId: meeting.id, startMs: 0, endMs: 1_000, track: 'me', speaker: 'me', text: 'I will send the draft.' },
    { meetingId: meeting.id, startMs: 1_000, endMs: 2_000, track: 'them', speaker: 'Ana', text: 'Friday works.' },
  ])
  if (withSummary) store.setNotes(meeting.id, { enhanced: 'Fictional meeting summary.' })
  return meeting
}

const receiver = (fetch: typeof globalThis.fetch = globalThis.fetch, ready = () => true) =>
  createMeetingWebhook({ store, config: () => config, openSecret: () => signingSecret, ready, fetch, now: () => now })

describe('meeting webhook', () => {
  it('accepts HTTPS and loopback HTTP without credentials or redirects in the URL', () => {
    expect(meetingWebhookUrl('https://example.test/hook')).toBe('https://example.test/hook')
    expect(meetingWebhookUrl('http://127.0.0.1:8787/hook')).toBe('http://127.0.0.1:8787/hook')
    expect(meetingWebhookUrl('http://[::1]:8787/hook')).toBe('http://[::1]:8787/hook')
    expect(meetingWebhookUrl('http://example.test/hook')).toBeUndefined()
    expect(meetingWebhookUrl('http://localhost.example.test/hook')).toBeUndefined()
    expect(meetingWebhookUrl('https://user:pass@example.test/hook')).toBeUndefined()
    expect(meetingWebhookUrl('file:///tmp/hook')).toBeUndefined()
    expect(meetingWebhookUrl('https://example.test/hook#fragment')).toBeUndefined()
  })

  it('leaves the network untouched while disabled or while a transcript is not ready', async () => {
    const send = vi.fn<typeof fetch>(async () => new Response())
    const old = config
    config = undefined
    record()
    await receiver(send).tick()
    expect(send).not.toHaveBeenCalled()
    config = old
    await receiver(send, () => false).tick()
    expect(send).not.toHaveBeenCalled()
  })

  it('skips earlier meetings, prepared notes, ongoing recordings, failed or still processing transcripts, and silence', async () => {
    record({ endedAt: enabledAt - 1 })
    record({ state: 'prepared' })
    record({ state: 'recording' })
    record({ transcriptionPending: true })
    record({ transcriptionAgain: true })
    record({ transcriptionState: 'queued' })
    record({ transcriptionState: 'error' })
    record({}, false)
    const send = vi.fn<typeof fetch>(async () => new Response())
    await receiver(send).tick()
    expect(send).not.toHaveBeenCalled()
  })

  it('waits for a saved summary and for a resumed meeting to finish again', async () => {
    const meeting = record({ state: 'stopped' }, true, false)
    const send = vi.fn<typeof fetch>(async () => new Response(null, { status: 204 }))
    const webhook = receiver(send)
    await webhook.tick()
    expect(send).not.toHaveBeenCalled()

    store.updateMeeting(meeting.id, { state: 'done' })
    await webhook.tick()
    expect(send).not.toHaveBeenCalled()
    store.setNotes(meeting.id, { enhanced: 'Summary saved after retry.' })
    await webhook.tick()
    expect(send).toHaveBeenCalledTimes(1)

    store.updateMeeting(meeting.id, { state: 'stopped', endedAt: now })
    store.addSegments([{ meetingId: meeting.id, startMs: 2_000, endMs: 3_000, track: 'me', speaker: 'me', text: 'Another decision.' }])
    await receiver(send).tick()
    expect(send).toHaveBeenCalledTimes(1)
    store.setNotes(meeting.id, { enhanced: 'Summary of both recordings.' })
    store.updateMeeting(meeting.id, { state: 'done' })
    await receiver(send).tick()
    expect(send).toHaveBeenCalledTimes(2)
    expect(JSON.parse(String(send.mock.calls[1]?.[1]?.body))).toMatchObject({ revision_sequence: 2 })
  })

  it('signs a metadata-only event and remembers a successful delivery', async () => {
    const meeting = record()
    const send = vi.fn<typeof fetch>(async () => new Response(null, { status: 204 }))
    const webhook = receiver(send)
    await webhook.tick()
    await receiver(send).tick()
    expect(send).toHaveBeenCalledTimes(1)
    const [url, request] = send.mock.calls[0]!
    const body = String(request!.body)
    const event = JSON.parse(body)
    const headers = new Headers(request!.headers)
    expect(url).toBe(config!.url)
    expect(request?.redirect).toBe('error')
    expect(event).toMatchObject({ schema_version: 1, type: 'meeting.transcript_ready', revision_sequence: 1, meeting: { id: meeting.id } })
    expect(event).not.toHaveProperty('segments')
    expect(body).not.toContain('Friday works.')
    expect(body).not.toContain('ana@example.test')
    expect(body).not.toContain('Fictional meeting summary.')
    expect(headers.get('X-Yogurt-Delivery')).toBe(event.id)
    const signed = [event.id, headers.get('X-Yogurt-Timestamp'), body].join('.')
    expect(headers.get('X-Yogurt-Signature')).toBe('sha256=' + createHmac('sha256', signingSecret).update(signed).digest('hex'))
  })

  it('delivers structured segments over real loopback HTTP when explicitly chosen', async () => {
    const received: string[] = []
    const server = createServer((req, res) => {
      req.setEncoding('utf8')
      let body = ''
      req.on('data', chunk => { body += chunk })
      req.on('end', () => { received.push(body); res.writeHead(202).end() })
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    try {
      const address = server.address()
      if (!address || typeof address === 'string') throw new Error('The test receiver did not bind a TCP port')
      config = { ...config!, url: `http://127.0.0.1:${address.port}/meetings`, includeTranscript: true }
      record()
      const webhook = receiver()
      await webhook.tick()
      expect(received).toHaveLength(1)
      expect(JSON.parse(received[0]!).segments).toEqual([
        { start_ms: 0, end_ms: 1_000, is_me: true, speaker: null, text: 'I will send the draft.' },
        { start_ms: 1_000, end_ms: 2_000, is_me: false, speaker: 'Ana', text: 'Friday works.' },
      ])
    } finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())) }
  })

  it('retains the delivery id and retries on schedule after a restart', async () => {
    record()
    const send = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValue(new Response(null, { status: 204 }))
    const original = receiver(send)
    await original.tick()
    expect(original.retrying()).toBe(true)
    const restarted = receiver(send)
    await restarted.tick()
    expect(send).toHaveBeenCalledTimes(1)
    now += 5_000
    await restarted.tick()
    expect(send).toHaveBeenCalledTimes(2)
    expect(send.mock.calls[1]?.[1]?.body).toBe(send.mock.calls[0]?.[1]?.body)
    expect(new Headers(send.mock.calls[1]?.[1]?.headers).get('X-Yogurt-Timestamp'))
      .not.toBe(new Headers(send.mock.calls[0]?.[1]?.headers).get('X-Yogurt-Timestamp'))
    expect(restarted.retrying()).toBe(false)
  })

  it('sends a new revision for transcript changes and skips title and summary changes', async () => {
    const meeting = record()
    const send = vi.fn<typeof fetch>(async () => new Response(null, { status: 204 }))
    const webhook = receiver(send)
    await webhook.tick()
    store.updateMeeting(meeting.id, { title: 'New title' })
    store.setNotes(meeting.id, { enhanced: 'Updated summary.' })
    await webhook.tick()
    expect(send).toHaveBeenCalledTimes(1)
    store.addSegments([{ meetingId: meeting.id, startMs: 2_000, endMs: 3_000, track: 'them', speaker: 'Ana', text: 'One final point.' }])
    await webhook.tick()
    expect(send).toHaveBeenCalledTimes(2)
    const events = send.mock.calls.map(([, init]) => JSON.parse(String(init?.body)))
    expect(events[1].meeting.id).toBe(events[0].meeting.id)
    expect(events.map(e => e.revision_sequence)).toEqual([1, 2])
    expect(events[1].revision).not.toBe(events[0].revision)
    expect(events[1].id).not.toBe(events[0].id)
  })

  it('never sends a pending meeting to a replacement destination automatically', async () => {
    record()
    const send = vi.fn<typeof fetch>(async () => new Response(null, { status: 503 }))
    const webhook = receiver(send)
    await webhook.tick()
    now += 5_000
    config = { ...config!, id: 'fresh-destination', url: 'https://example.test/new', enabledAt: now }
    await webhook.tick()
    expect(send).toHaveBeenCalledTimes(1)
    expect(webhook.retrying()).toBe(false)
  })

  it('reserves the sequence before delivery so the next revision cannot reuse it after an unacknowledged attempt', async () => {
    const meeting = record()
    const send = vi.fn<typeof fetch>()
    const original = receiver(send)
    send.mockImplementationOnce(async () => { original.stop(); return new Response(null, { status: 204 }) })
    send.mockResolvedValue(new Response(null, { status: 204 }))
    await original.tick()
    store.addSegments([{ meetingId: meeting.id, startMs: 2_000, endMs: 3_000, track: 'them', speaker: 'Ana', text: 'Revised.' }])
    await receiver(send).tick()
    const events = send.mock.calls.map(([, init]) => JSON.parse(String(init?.body)))
    expect(events.map(e => e.revision_sequence)).toEqual([1, 2])
  })
})
