import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const adapter = vi.hoisted(() => vi.fn())
const spoken = vi.hoisted(() => vi.fn((_vendor: string, _languages: string[]) => true))
vi.mock('../src/main/asr/cloud/vendors', () => ({ speaks: spoken, ADAPTERS: { assemblyai: adapter, deepgram: adapter, elevenlabs: adapter, openai: adapter, soniox: adapter } }))
vi.mock('../src/main/asr/aec3', () => ({ loadAec3: async () => {}, aec3: vi.fn(() => null) }))

import { Capture, encodeFrame, hookCapture, recordingFinished, setMicMuted, type CaptureProc } from '../src/main/capture'
import { hookTranscription, settleTranscription, stopTranscriptionServer, transcribeRecorded } from '../src/main/asr'
import { CloudError, type CloudRequest } from '../src/main/asr/cloud/types'
import { withCloud, type CloudSession } from '../src/main/asr/cloud/withCloud'
import type { Chunk } from '../src/main/asr/chunker'
import type { WhisperServer } from '../src/main/asr/server'
import type { Line } from '../src/main/asr/transcribe'
import { openStore, type Meeting, type Store } from '../src/main/store'
import { WidgetModel } from '../src/main/widgetModel'

const chunk = (o: Partial<Chunk> = {}): Chunk => ({ track: 'them', startMs: 10_000, samples: new Float32Array(16000 * 5).fill(0.1), clearMs: 2000, levels: new Array(50).fill(2), ...o })
const local = vi.fn(async (c: Chunk): Promise<Line[]> => [{ track: c.track, startMs: c.startMs, endMs: c.startMs + 1000, text: 'local' }])
const texts = (l: Line[]) => l.map((x) => x.text)

function session(o: Partial<CloudSession> = {}) {
  const problems: string[] = [], heard: Array<[string, number]> = [], answered: string[] = []
  const read = withCloud(local, { cloud: () => ({ vendor: 'deepgram', key: 'k' }), languages: () => ['en'], fetchFn: fetch,
    onProblem: (_v, k) => problems.push(k), onHeard: (l, n) => heard.push([l, n]), onAnswered: (v) => answered.push(v), ...o })
  return { read, problems, heard, answered }
}

beforeEach(() => { adapter.mockReset(); local.mockClear(); spoken.mockReset(); spoken.mockReturnValue(true); adapter.mockResolvedValue({ text: 'cloud' }) })
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

describe('withCloud', () => {
  it('sends finished chunks to the cloud as one line, partials to this computer', async () => {
    const s = session()
    expect(await s.read(chunk())).toEqual([{ track: 'them', startMs: 10_000, endMs: 15_000, text: 'cloud' }])
    expect(texts(await s.read(chunk(), { partial: true }))).toEqual(['local'])
    expect(adapter).toHaveBeenCalledTimes(1)
    expect(s.answered).toEqual(['deepgram'])
    expect(s.heard).toEqual([['en', 5]])
  })

  it('bills nothing for faint or very short chunks, or with no service picked', async () => {
    await session().read(chunk({ clearMs: 200 }))
    await session().read(chunk({ samples: new Float32Array(1600), clearMs: undefined }))
    await session({ cloud: () => undefined }).read(chunk())
    expect(adapter).not.toHaveBeenCalled()
    expect(local).toHaveBeenCalledTimes(3)
  })

  it('cuts lines at long pauses and sentence ends, keeping the text\'s punctuation', async () => {
    adapter.mockResolvedValue({ text: 'Hello there. ¿Qué tal? fine then later', words: [
      ['Hello', 0, 300], ['there', 350, 600], ['Qué', 700, 900], ['tal', 950, 1100], ['fine', 1200, 1400], ['then', 1450, 1600], ['later', 3000, 99_000],
    ].map(([text, startMs, endMs]) => ({ text, startMs, endMs })) })
    expect((await session().read(chunk())).map((l) => [l.text, l.startMs, l.endMs])).toEqual([
      ['Hello there.', 10_000, 10_600], ['¿Qué tal?', 10_700, 11_100], ['fine then', 11_200, 11_600], ['later', 13_000, 15_000]])
  })

  it('drops the lines local readings drop too', async () => {
    for (const text of ['[BLANK_AUDIO]', 'Subtitles by someone', '']) {
      adapter.mockResolvedValue({ text })
      expect(await session().read(chunk())).toEqual([])
    }
    adapter.mockResolvedValue({ text: 'Thank you.' })
    expect(await session().read(chunk({ levels: new Array(50).fill(0.1) }))).toEqual([])
    expect(local).not.toHaveBeenCalled()
  })

  it.each(['key', 'credit'] as const)('after %s is refused stays on this computer, until another key', async (kind) => {
    let key = 'a'
    const s = session({ cloud: () => ({ vendor: 'openai', key }) })
    adapter.mockRejectedValueOnce(new CloudError(kind, 'no'))
    expect(texts(await s.read(chunk()))).toEqual(['local'])
    await s.read(chunk())
    expect(adapter).toHaveBeenCalledTimes(1)
    expect(s.problems).toEqual([kind])
    key = 'b'
    expect(texts(await s.read(chunk()))).toEqual(['cloud'])
  })

  it('waits out a rate limit, and a minute after two failures in a row; bad audio costs only its own chunk', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(0)
    const s = session()
    adapter.mockRejectedValueOnce(new CloudError('audio', 'bad'))
    await s.read(chunk())
    expect(texts(await s.read(chunk()))).toEqual(['cloud'])
    adapter.mockRejectedValueOnce(new CloudError('rate', 'slow down'))
    await s.read(chunk())
    vi.setSystemTime(9_999); await s.read(chunk())
    expect(adapter).toHaveBeenCalledTimes(3)
    vi.setSystemTime(10_000); await s.read(chunk())
    expect(adapter).toHaveBeenCalledTimes(4)
    adapter.mockRejectedValue(new CloudError('unavailable', 'down'))
    await s.read(chunk()); expect(s.problems).toEqual([])
    await s.read(chunk()); expect(s.problems).toEqual(['unavailable'])
    vi.setSystemTime(69_000); await s.read(chunk())
    expect(adapter).toHaveBeenCalledTimes(6)
    vi.setSystemTime(70_000); await s.read(chunk())
    expect(adapter).toHaveBeenCalledTimes(7)
  })

  it('tells at once about a rate limit that asks for a long wait', async () => {
    adapter.mockRejectedValueOnce(new CloudError('rate', 'slow down', 3_600_000))
    const s = session()
    await s.read(chunk())
    expect(texts(await s.read(chunk()))).toEqual(['local'])
    expect(s.problems).toEqual(['rate'])
    expect(adapter).toHaveBeenCalledTimes(1)
  })

  it('reads on this computer when the service hangs, even if the adapter ignores its signal', async () => {
    const limit = new AbortController()
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(limit.signal)
    adapter.mockReturnValue(new Promise(() => {}))
    const reading = session().read(chunk())
    limit.abort(new DOMException('timed out', 'TimeoutError'))
    expect(texts(await reading)).toEqual(['local'])
    expect(timeout).toHaveBeenCalledWith(12_000)
    adapter.mockResolvedValue({ text: 'cloud' })
    await session({ cloud: () => ({ vendor: 'soniox', key: 'k' }) }).read(chunk())
    expect(timeout).toHaveBeenLastCalledWith(20_000)
  })

  it('uploads nothing in a language the service does not transcribe, and says so once', async () => {
    spoken.mockReturnValue(false)
    const told = vi.fn()
    const s = session({ onUnspoken: told })
    expect(texts(await s.read(chunk()))).toEqual(['local'])
    await s.read(chunk())
    expect(adapter).not.toHaveBeenCalled()
    expect(told).toHaveBeenCalledTimes(1)
  })

  it('reports and sets aside a service that refuses every piece of audio', async () => {
    adapter.mockRejectedValue(new CloudError('audio', 'bad request'))
    const s = session()
    for (let i = 0; i < 20; i++) await s.read(chunk())
    expect(s.problems).toEqual(['audio'])
    expect(adapter).toHaveBeenCalledTimes(3)
  })

  it('sets aside a service that fails every other request', async () => {
    let n = 0
    adapter.mockImplementation(async () => { if (n++ % 2 === 0) throw new CloudError('unavailable', 'timed out'); return { text: 'cloud' } })
    const s = session()
    for (let i = 0; i < 20; i++) await s.read(chunk())
    expect(s.problems).toEqual(['unavailable'])
    expect(adapter).toHaveBeenCalledTimes(7)
  })

  it('keeps a chunk here when there is no time to wait for the service', async () => {
    const readHere = vi.fn()
    expect(texts(await session({ hurried: () => true, onReadHere: readHere }).read(chunk()))).toEqual(['local'])
    expect(adapter).not.toHaveBeenCalled()
    expect(readHere).toHaveBeenCalledTimes(1)
  })

  it('throws only when the caller stops', async () => {
    const stop = new AbortController()
    adapter.mockImplementation(({ signal }: CloudRequest) => new Promise((_r, reject) => signal.addEventListener('abort', () => reject(signal.reason))))
    const reading = session({ signal: stop.signal }).read(chunk())
    stop.abort()
    await expect(reading).rejects.toThrow()
    expect(local).not.toHaveBeenCalled()
  })
})

const tone = (sec: number) => Float32Array.from({ length: sec * 16000 }, (_, i) => 0.3 * Math.sin(i / 10))
let store: Store
const disposers: Array<() => void> = []

type Hook = Parameters<typeof hookTranscription>[0]
function rig(o: { recordings?: boolean; current?: () => { vendor: 'deepgram'; key: string } | undefined; hook?: Partial<Hook> } = {}) {
  store = openStore(':memory:')
  const starts: Array<(m: Meeting) => void> = [], stops: Array<(m: Meeting) => void> = []
  const onStart = (fn: (m: Meeting) => void) => { starts.push(fn); return () => {} }
  const onStop = (fn: (m: Meeting) => void) => { stops.push(fn); return () => {} }
  const out = new PassThrough(), stdin = new PassThrough(), ev = new EventEmitter()
  stdin.on('data', (d: Buffer) => { if (d.toString().includes('stop')) setImmediate(() => ev.emit('exit', 0, null)) })
  const proc: CaptureProc = { stdout: out, stdin, on: (e, fn) => { ev.on(e, fn); return proc }, kill: () => { ev.emit('exit', null, 'SIGKILL'); return true } }
  const warns: string[] = [], problems: string[] = []
  disposers.push(hookTranscription({ store, modelPath: () => '/model.bin', send: () => {}, warn: (c) => warns.push(c), onStart, onStop, transcriber: local,
    cloud: { current: o.current ?? (() => ({ vendor: 'deepgram', key: 'k' })), recordings: () => !!o.recordings, languages: () => ['en'], fetchFn: fetch, problem: (_v, k) => problems.push(k), answered: () => {} },
    ...o.hook }))
  hookCapture({ dirOf: (id) => `/m/${id}`, onStart, onStop, stopMeeting: () => {}, start: () => new Capture(proc), join: async () => {} })
  const meeting = store.createMeeting({ title: 't', startedAt: 1, endedAt: null, eventId: null, app: null, attendees: [], state: 'recording' })
  return {
    meeting, warns, problems,
    begin: () => starts.forEach((f) => f(meeting)),
    send: (m: Parameters<typeof encodeFrame>[0]) => out.write(encodeFrame(m)),
    pcm: (track: 'me' | 'them', ms: number, x: Float32Array) => { for (let i = 0; i < x.length; i += 1600) out.write(encodeFrame({ t: 'pcm', track, ms: ms + i / 16, samples: x.subarray(i, i + 1600) })) },
    stop: async () => { stops.forEach((f) => f(meeting)); await recordingFinished(meeting.id); await settleTranscription(5000) },
  }
}

describe('cloud speech in a meeting', () => {
  afterEach(async () => { disposers.splice(0).forEach((d) => d()); await settleTranscription(2000); stopTranscriptionServer() })

  it('never sends muted audio', async () => {
    const r = rig()
    r.begin()
    r.pcm('me', 0, tone(3))
    await new Promise((done) => setTimeout(done, 20))
    // the mute is confirmed for a moment inside the chunk still being collected: what came after it is not sent
    setMicMuted(r.meeting.id, true)
    r.send({ t: 'mic-muted', id: 1, muted: true, ms: 1000 })
    await new Promise((done) => setTimeout(done, 20))
    r.pcm('me', 3000, tone(3))
    await r.stop()
    expect(adapter).toHaveBeenCalledTimes(1)
    expect((adapter.mock.calls[0][0] as CloudRequest).wav.length).toBe(44 + 16000 * 2)
  })

  it('tells once that it continues here, keeps every chunk, and the transcript is complete', async () => {
    adapter.mockRejectedValue(new CloudError('key', 'refused'))
    const r = rig()
    r.begin()
    r.pcm('them', 0, tone(1)); r.pcm('them', 5000, tone(1))
    await r.stop()
    expect(texts(store.segments(r.meeting.id))).toEqual(['local', 'local'])
    expect(r.warns).toEqual(['cloud-key'])
    expect(r.problems).toEqual(['key'])
    expect(store.meeting(r.meeting.id)?.transcriptionPending).toBeFalsy()
  })

  const tick = () => new Promise((done) => setTimeout(done, 20))

  it.each(['refused', 'removed', 'not spoken'])('pauses live transcription on a slow computer when the service is %s', async (how) => {
    let chosen: { vendor: 'deepgram'; key: string } | undefined = { vendor: 'deepgram', key: 'k' }
    const r = rig({ current: () => chosen, hook: { afterMeeting: () => true } })
    if (how === 'refused') adapter.mockRejectedValue(new CloudError('key', 'refused'))
    if (how === 'not spoken') spoken.mockReturnValue(false)
    r.begin()
    if (how === 'removed') chosen = undefined
    r.pcm('them', 0, tone(1)); r.pcm('them', 5000, tone(1))
    await tick()
    r.pcm('them', 10_000, tone(1))
    await r.stop()
    // the note for a pause known from the start waits for the recorder to open
    if (how === 'not spoken') await new Promise((done) => setTimeout(done, 450))
    expect(r.warns).toContain('live-paused')
    expect(local.mock.calls.length).toBeLessThanOrEqual(1)
    expect(store.meeting(r.meeting.id)?.transcriptionPending).toBe(true)
  })

  it('leaves what waits to this computer once the backlog is long', async () => {
    adapter.mockImplementation(() => new Promise((done) => setTimeout(() => done({ text: 'cloud' }), 10)))
    const r = rig()
    r.begin()
    for (let i = 0; i < 12; i++) r.pcm('them', i * 15_000, tone(10))
    await r.stop()
    expect(local).toHaveBeenCalled()
    expect(store.segments(r.meeting.id).length).toBe(adapter.mock.calls.length + local.mock.calls.length)
  })

  it('stops waiting for the service a while after Stop', async () => {
    let now = Date.now()
    vi.spyOn(Date, 'now').mockImplementation(() => now)
    adapter.mockImplementation(async () => { now += 25_000; return { text: 'cloud' } })
    const r = rig()
    r.begin()
    r.pcm('them', 0, tone(1)); r.pcm('them', 5000, tone(1)); r.pcm('them', 10_000, tone(1))
    await r.stop()
    expect(adapter.mock.calls.length).toBeLessThan(3)
    expect(store.segments(r.meeting.id).length).toBe(3)
  })

  it('uses the service for a meeting\'s own first transcription without the recordings setting', async () => {
    const r = rig()
    async function* audio() { yield tone(2) }
    expect(await transcribeRecorded(r.meeting.id, { them: audio() }, undefined, { ownAudio: true })).toBe(true)
    expect(texts(store.segments(r.meeting.id))).toEqual(['cloud'])
  })

  it.each([false, true])('notes a meeting to read again only if this computer read some of it (%s)', async (fails) => {
    if (fails) adapter.mockRejectedValue(new CloudError('key', 'refused'))
    const wanted: Array<string | undefined> = []
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ segments: [{ start: 0, end: 1, text: ' bonjour' }], language: 'french' })))
    const server = () => ({ url: async () => 'http://speech.test', resetBudget: () => {}, gpuAgain: () => false, timeoutMs: () => 30_000, timed: () => {}, tooSlow: false, cpuRtf: null, cpuOnly: false, wedged: async () => 'http://speech.test', alive: async () => true, kill: () => {}, stop: async () => {} }) as unknown as WhisperServer
    const r = rig({ hook: { transcriber: undefined, server, spoken: () => 'ja', wantCohere: (id) => wanted.push(id) } })
    r.begin()
    r.pcm('them', 0, tone(3))
    await r.stop()
    vi.unstubAllGlobals()
    // fetched either way; noted for reading again only when whisper's lines are in the transcript
    expect(wanted).toEqual(fails ? [undefined, r.meeting.id] : [])
  })

  it.each([false, true])('a saved recording uses the cloud only when allowed (%s)', async (recordings) => {
    const r = rig({ recordings })
    async function* audio() { yield tone(2) }
    expect(await transcribeRecorded(r.meeting.id, { them: audio() })).toBe(true)
    expect(texts(store.segments(r.meeting.id))).toEqual([recordings ? 'cloud' : 'local'])
    expect(adapter).toHaveBeenCalledTimes(recordings ? 1 : 0)
  })
})

describe('the recorder\'s notice', () => {
  it('says the transcription continues, without hiding a notice about missing lines', () => {
    const w = new WidgetModel()
    w.start({ id: 'm', title: 't', startedAt: 0 })
    w.warn('cloud-down', 0)
    expect(w.view(1)?.note?.text).toContain('continues on this computer')
    w.warn('falling-behind', 10)
    w.warn('cloud-credit', 20)
    expect(w.view(30)?.note?.text).toContain('falling behind')
  })
})
