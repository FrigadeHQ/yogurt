import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { hookTranscription, releaseIdleSpeech, settleTranscription, stopTranscriptionServer } from '../src/main/asr'
import type { WhisperServer } from '../src/main/asr/server'
import type { Spoken } from '../src/shared/spoken'
import { openStore, type Meeting, type Store } from '../src/main/store'

// the session around the pipeline; the echo canceller is tested on its own
vi.mock('../src/main/asr/aec3', () => ({ loadAec3: async () => {}, aec3: vi.fn(() => null) }))

let store: Store
beforeEach(() => { store = openStore(':memory:') })
const meeting = (): Meeting => store.createMeeting({ title: 't', startedAt: 1, endedAt: null, eventId: null, app: null, attendees: [], state: 'recording' })
const disposers: Array<() => void> = []
afterEach(async () => { disposers.splice(0).forEach((d) => d()); await settleTranscription(2000); stopTranscriptionServer() })

/** stand-in speech servers, remembered by the model they were started for */
function fakeServers() {
  const made: Array<{ model: string; pidFile?: string; urls: number; stops: number }> = []
  const make = (model: string, pidFile?: string) => {
    const rec = { model, pidFile, urls: 0, stops: 0 }
    made.push(rec)
    return { url: async () => { rec.urls++; return 'http://127.0.0.1:1' }, resetBudget: () => {}, gpuAgain: () => false, timeoutMs: () => 30_000, timed: () => {}, tooSlow: false, cpuRtf: null, cpuOnly: false, wedged: async () => 'http://127.0.0.1:1', alive: async () => true, kill: () => {}, stop: async () => { rec.stops++ } } as unknown as WhisperServer
  }
  return { made, make, of: (model: string) => made.filter((m) => m.model === model) }
}

function hooks(o: { whisper: string; parakeet?: { model: string; lid: string }; spoken?: Spoken; off?: string | null; afterMeeting?: boolean }) {
  const s = fakeServers()
  const starts: Array<(m: Meeting) => void> = [], stops: Array<(m: Meeting) => void> = []
  const warns: string[] = []
  disposers.push(hookTranscription({
    store, modelPath: () => o.whisper, send: () => {}, warn: (c) => warns.push(c), server: s.make, serverIdleMs: 60_000, pidFile: join('/profile', 'whisper-server.pid'),
    parakeet: () => o.parakeet, parakeetOff: () => o.off ?? null, spoken: () => o.spoken ?? 'en', afterMeeting: () => !!o.afterMeeting,
    onStart: (fn) => { starts.push(fn) }, onStop: (fn) => { stops.push(fn) },
  }))
  return { s, warns, begin: (m: Meeting) => starts.forEach((f) => f(m)), end: async (m: Meeting) => { stops.forEach((f) => f(m)); await settleTranscription(2000) } }
}

/** what the log said under the ASR tag */
function asrLog() {
  const spy = vi.spyOn(console, 'info').mockImplementation(() => {})
  return { lines: () => spy.mock.calls.filter((a) => a[0] === 'ASR').map((a) => String(a[1])), restore: () => spy.mockRestore() }
}

describe('a meeting with Parakeet', () => {
  it('English only: parakeet-server is warmed up, whisper is not started at all, and the log says who reads and why', async () => {
    const log = asrLog()
    try {
      const h = hooks({ whisper: '/m/ggml-base-q5_1.bin', parakeet: { model: '/m/ggml-parakeet-tdt-0.6b-v3-q8_0.bin', lid: '/m/ggml-base-q5_1.bin' } })
      const m = meeting()
      h.begin(m)
      expect(h.s.of('/m/ggml-parakeet-tdt-0.6b-v3-q8_0.bin')[0]).toMatchObject({ urls: 1, pidFile: join('/profile', 'parakeet-server.pid') })
      expect(h.s.of('/m/ggml-base-q5_1.bin').reduce((n, x) => n + x.urls, 0)).toBe(0)
      expect(log.lines().find((l) => l.startsWith('meeting start'))).toMatch(/Parakeet \(ggml-parakeet-tdt-0\.6b-v3-q8_0\.bin\) reads both tracks, the language is given as en; whisper \(ggml-base-q5_1\.bin\) stands by/)
      await h.end(m)
    } finally { log.restore() }
  })
  it('Multi-language: Parakeet and the small whisper that hears languages are warmed up; the bigger whisper waits until a track needs it', async () => {
    const log = asrLog()
    try {
      const h = hooks({ whisper: '/m/ggml-large-v3-turbo-q5_0.bin', parakeet: { model: '/m/pk.bin', lid: '/m/ggml-base-q5_1.bin' }, spoken: 'multi' })
      const m = meeting()
      h.begin(m)
      expect(h.s.of('/m/pk.bin')[0].urls).toBe(1)
      expect(h.s.of('/m/ggml-base-q5_1.bin')[0]).toMatchObject({ urls: 1, pidFile: join('/profile', 'whisper-server-lid.pid') })
      expect(h.s.of('/m/ggml-large-v3-turbo-q5_0.bin')[0].urls).toBe(0)
      expect(log.lines().find((l) => l.startsWith('meeting start'))).toMatch(/Multi-language: whisper \(ggml-base-q5_1\.bin\) hears each track's language first, then Parakeet \(pk\.bin\) reads the languages it covers and whisper \(ggml-large-v3-turbo-q5_0\.bin\) the rest/)
      await h.end(m)
    } finally { log.restore() }
  })
  it('Multi-language with only the small whisper: it hears the languages itself, and no third server is made', async () => {
    const h = hooks({ whisper: '/m/ggml-base-q5_1.bin', parakeet: { model: '/m/pk.bin', lid: '/m/ggml-base-q5_1.bin' }, spoken: 'multi' })
    const m = meeting()
    h.begin(m)
    expect(h.s.made.map((x) => x.model).sort()).toEqual(['/m/ggml-base-q5_1.bin', '/m/pk.bin'])
    expect(h.s.of('/m/ggml-base-q5_1.bin')[0].urls).toBe(1)
    await h.end(m)
  })
  it('a computer whose whisper only transcribes after the meeting is live with Parakeet', async () => {
    const h = hooks({ whisper: '/m/ggml-small-q5_1.bin', parakeet: { model: '/m/pk.bin', lid: '/m/ggml-base-q5_1.bin' }, afterMeeting: true })
    const m = meeting()
    h.begin(m)
    await new Promise((r) => setTimeout(r, 450))
    expect(h.warns).not.toContain('live-paused')
    await h.end(m)
  })
  it('every speech server goes when they are let go, and the next meeting starts new ones', async () => {
    const h = hooks({ whisper: '/m/turbo.bin', parakeet: { model: '/m/pk.bin', lid: '/m/base.bin' }, spoken: 'multi' })
    const a = meeting()
    h.begin(a); await h.end(a)
    await releaseIdleSpeech()
    expect(h.s.made.map((x) => x.stops)).toEqual([1, 1, 1])
    const b = meeting()
    h.begin(b)
    expect(h.s.made).toHaveLength(6)
    await h.end(b)
  })
})

describe('a meeting without Parakeet', () => {
  it('the kill switch: whisper reads every language as before, and the log says the switch is why', async () => {
    const log = asrLog()
    try {
      const h = hooks({ whisper: '/m/ggml-large-v3-turbo-q5_0.bin', off: 'YOGURT_ASR=whisper' })
      const m = meeting()
      h.begin(m)
      expect(h.s.made.map((x) => x.model)).toEqual(['/m/ggml-large-v3-turbo-q5_0.bin'])
      expect(h.s.made[0].urls).toBe(1)
      expect(log.lines().find((l) => l.startsWith('meeting start'))).toMatch(/whisper \(ggml-large-v3-turbo-q5_0\.bin\) reads every language: YOGURT_ASR=whisper/)
      await h.end(m)
    } finally { log.restore() }
  })
  it('not downloaded yet (an install from before it): whisper as before, and the log says so', async () => {
    const log = asrLog()
    try {
      const h = hooks({ whisper: '/m/ggml-large-v3-turbo-q5_0.bin' })
      const m = meeting()
      h.begin(m)
      expect(h.s.made).toHaveLength(1)
      expect(log.lines().find((l) => l.startsWith('meeting start'))).toMatch(/reads every language: Parakeet is not in use on this computer/)
      await h.end(m)
    } finally { log.restore() }
  })
  it('a computer that transcribes after the meeting still does', async () => {
    const h = hooks({ whisper: '/m/ggml-small-q5_1.bin', afterMeeting: true })
    const m = meeting()
    h.begin(m)
    await vi.waitFor(() => expect(h.warns).toContain('live-paused'))
    await h.end(m)
  })
})
