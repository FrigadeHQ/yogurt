import { describe, expect, it, vi } from 'vitest'
import { sonioxCleanups } from '../src/main/asr/cloud/soniox'
import { ADAPTERS, speaks } from '../src/main/asr/cloud/vendors'
import { CloudError, type CloudRequest } from '../src/main/asr/cloud/types'
import { SPEECH_VENDORS, type SpeechVendor } from '../src/shared/speechCloud'

const KEY = 'sk-test-0123456789'
const json = (body: unknown, status = 200, headers?: Record<string, string>) => new Response(JSON.stringify(body), { status, headers })

type Call = { url: string; method: string; headers: Record<string, string>; body: any; signal: AbortSignal }
function fake(answer: (c: Call) => Response | Promise<Response>) {
  const calls: Call[] = []
  const fetchFn = (async (url: string, init: any) => {
    const call = { url, method: init.method ?? 'GET', headers: init.headers, body: init.body, signal: init.signal }
    expect(init.redirect).toBe('error')
    calls.push(call)
    return answer(call)
  }) as unknown as typeof fetch
  return { calls, fetchFn }
}
const request = (fetchFn: typeof fetch, o: Partial<CloudRequest> = {}): CloudRequest => ({ wav: Buffer.from('RIFFdata'), key: KEY, languages: ['hi', 'en'], signal: new AbortController().signal, fetchFn, ...o })
const failure = async (vendor: SpeechVendor, response: Response, o: Partial<CloudRequest> = {}): Promise<CloudError> => {
  const { fetchFn } = fake(() => response)
  const error = await ADAPTERS[vendor](request(fetchFn, o)).then(() => null, (e) => e)
  expect(error).toBeInstanceOf(CloudError)
  expect(error.message).not.toContain(KEY)
  return error
}

/** Soniox's five steps; `over` replaces an answer */
function sonioxServer(over: (c: Call) => Response | undefined = () => undefined) {
  return fake((c) => {
    const own = over(c)
    if (own) return own
    if (c.method === 'DELETE') return new Response(null, { status: 204 })
    if (c.url.endsWith('/v1/files')) return json({ id: 'f1' }, 201)
    if (c.url.endsWith('/v1/transcriptions')) return json({ id: 't1', status: 'queued' }, 201)
    if (c.url.endsWith('/transcript')) return json({ text: 'Hello there.', tokens: [] })
    return json({ id: 't1', status: 'completed' })
  })
}
const deleted = (calls: Call[]) => calls.filter((c) => c.method === 'DELETE').map((c) => c.url.split('/v1')[1])

describe('request and reading', () => {
  it('AssemblyAI', async () => {
    const { calls, fetchFn } = fake(() => json({ text: ' Hello there. ', words: [{ text: 'Hello', start: 100, end: 300 }, { text: 'there.', start: 320, end: 600 }] }))
    expect(await ADAPTERS.assemblyai(request(fetchFn))).toEqual({ text: 'Hello there.', words: [{ text: 'Hello', startMs: 100, endMs: 300 }, { text: 'there.', startMs: 320, endMs: 600 }] })
    expect(calls[0].url).toBe('https://sync.assemblyai.com/v1/transcribe')
    expect(calls[0].headers).toEqual({ Authorization: KEY, 'X-AAI-Model': 'universal-3-6-pro' })
    expect(JSON.parse(await calls[0].body.get('config').text())).toEqual({ language_codes: ['hi', 'en'], timestamps: true })
    expect([...calls[0].body.keys()]).toEqual(['config', 'audio'])
  })
  it('AssemblyAI leaves the words out when one has no times, and the languages when none are known', async () => {
    const { calls, fetchFn } = fake(() => json({ text: 'a b', words: [{ text: 'a', start: 0, end: 1 }, { text: 'b' }] }))
    expect(await ADAPTERS.assemblyai(request(fetchFn, { languages: [] }))).toEqual({ text: 'a b' })
    expect(JSON.parse(await calls[0].body.get('config').text())).toEqual({ timestamps: true })
  })
  it('Deepgram', async () => {
    const { calls, fetchFn } = fake(() => json({ results: { channels: [{ alternatives: [{ transcript: 'Hello.', languages: ['en'], words: [{ word: 'hello', punctuated_word: 'Hello.', start: 0.08, end: 0.5 }] }] }] } }))
    expect(await ADAPTERS.deepgram(request(fetchFn))).toEqual({ text: 'Hello.', words: [{ text: 'Hello.', startMs: 80, endMs: 500 }], language: 'en' })
    expect(calls[0].url).toBe('https://api.deepgram.com/v1/listen?model=nova-3&language=multi&smart_format=true&mip_opt_out=true&language_hint=hi&language_hint=en')
    expect(calls[0].headers).toEqual({ Authorization: `Token ${KEY}`, 'Content-Type': 'audio/wav' })
    expect(Buffer.from(calls[0].body).toString()).toBe('RIFFdata')
    await ADAPTERS.deepgram(request(fetchFn, { languages: ['de'] }))
    expect(calls[1].url).toContain('language=de&')
    expect(calls[1].url).not.toContain('language_hint')
    await ADAPTERS.deepgram(request(fetchFn, { languages: [] }))
    expect(calls[2].url).toContain('language=multi&')
    expect(calls[2].url).not.toContain('language_hint')
  })
  it('ElevenLabs', async () => {
    const { calls, fetchFn } = fake(() => json({ language_code: 'hin', text: 'Hello there', words: [{ text: 'Hello', type: 'word', start: 0.1, end: 0.4 }, { text: ' ', type: 'spacing', start: 0.4, end: 0.5 }, { text: 'there', type: 'word', start: 0.5, end: 0.9 }] }))
    expect(await ADAPTERS.elevenlabs(request(fetchFn))).toEqual({ text: 'Hello there', words: [{ text: 'Hello', startMs: 100, endMs: 400 }, { text: 'there', startMs: 500, endMs: 900 }], language: 'hi' })
    expect(calls[0].url).toBe('https://api.elevenlabs.io/v1/speech-to-text')
    expect(calls[0].headers).toEqual({ 'xi-api-key': KEY })
    const form = calls[0].body as FormData
    expect([form.get('model_id'), form.get('tag_audio_events'), form.get('language_code'), form.getAll('secondary_language_codes')]).toEqual(['scribe_v3', 'false', 'hi', ['en']])
  })
  it('OpenAI', async () => {
    const { calls, fetchFn } = fake(() => json({ text: 'Hello', languages: [{ code: 'en' }] }))
    expect(await ADAPTERS.openai(request(fetchFn))).toEqual({ text: 'Hello', language: 'en' })
    expect(calls[0].url).toBe('https://api.openai.com/v1/audio/transcriptions')
    expect(calls[0].headers).toEqual({ Authorization: `Bearer ${KEY}` })
    const form = calls[0].body as FormData
    expect([form.get('model'), form.getAll('languages[]'), form.has('language')]).toEqual(['gpt-transcribe', ['hi', 'en'], false])
  })
  it('Soniox uploads, waits, reads, deletes both, and joins pieces into words', async () => {
    let polls = 0
    const t = (text: string, start_ms: number, language = 'en') => ({ text, start_ms, end_ms: start_ms + 100, language })
    const { calls, fetchFn } = sonioxServer((c) => {
      if (c.method === 'GET' && c.url.endsWith('/t1')) return json({ status: ++polls < 2 ? 'processing' : 'completed' })
      if (c.url.endsWith('/transcript')) return json({ text: 'Beautiful day, 你好。', tokens: [t('Beau', 0), t('ti', 100), t('ful', 200), t(' day', 300), t(',', 400), t(' ', 450), t('你', 500, 'zh'), t('好', 600, 'zh'), t('。', 700, 'zh')] })
      return undefined
    })
    const reading = await ADAPTERS.soniox(request(fetchFn))
    expect(reading.text).toBe('Beautiful day, 你好。')
    expect(reading.words).toEqual([{ text: 'Beautiful', startMs: 0, endMs: 300 }, { text: 'day,', startMs: 300, endMs: 500 }, { text: '你', startMs: 500, endMs: 600 }, { text: '好。', startMs: 600, endMs: 800 }])
    expect(reading.language).toBe('en')
    expect(JSON.parse(calls[1].body)).toEqual({ model: 'stt-async-v6', file_id: 'f1', language_hints: ['hi', 'en'], enable_language_identification: true })
    expect(calls.every((c) => c.headers.Authorization === `Bearer ${KEY}`)).toBe(true)
    await vi.waitFor(() => expect(deleted(calls)).toEqual(['/transcriptions/t1', '/files/f1']))
  })
  it('Soniox does not wait for, or fail on, the cleanup', async () => {
    const held: Array<(r: Response) => void> = []
    const { fetchFn } = fake((c) => c.method === 'DELETE' ? new Promise<Response>((done) => held.push(done)) : c.url.endsWith('/transcript') ? json({ text: 'ok' }) : json({ id: 'x', status: 'completed' }))
    expect(await ADAPTERS.soniox(request(fetchFn))).toEqual({ text: 'ok' })
    let cleaned = false
    const waiting = sonioxCleanups().then(() => { cleaned = true })
    await vi.waitFor(() => expect(held).toHaveLength(1))
    expect(cleaned).toBe(false)
    held[0](new Response(null, { status: 204 }))
    await vi.waitFor(() => expect(held).toHaveLength(2))
    held[1](new Response(null, { status: 204 }))
    await waiting
  })
  it.each([409, 429, 0])('Soniox keeps at a delete answered %i, and deletes the file only after', async (status) => {
    vi.useFakeTimers()
    try {
      let refusals = 8 - 3
      const { calls, fetchFn } = sonioxServer((c) => {
        if (c.method !== 'DELETE' || !c.url.endsWith('/t1') || !refusals--) return undefined
        if (!status) throw new TypeError('fetch failed')
        return json({}, status)
      })
      const reading = ADAPTERS.soniox(request(fetchFn))
      await vi.advanceTimersByTimeAsync(60_000)
      await reading
      expect(deleted(calls)).not.toContain('/files/f1')
      await vi.advanceTimersByTimeAsync(300_000)
      await sonioxCleanups()
      expect(deleted(calls)).toEqual([...Array(6).fill('/transcriptions/t1'), '/files/f1'])
    } finally { vi.useRealTimers() }
  })
  it('Soniox gives up in the end, leaving the file its transcription refers to', async () => {
    vi.useFakeTimers()
    try {
      const { calls, fetchFn } = sonioxServer((c) => c.method === 'DELETE' ? json({}, 409) : undefined)
      const reading = ADAPTERS.soniox(request(fetchFn))
      await vi.advanceTimersByTimeAsync(600_000)
      await reading
      await sonioxCleanups()
      expect(deleted(calls)).toEqual(Array(7).fill('/transcriptions/t1'))
    } finally { vi.useRealTimers() }
  })
  it('Soniox deletes a transcription answered late before its file', async () => {
    const stop = new AbortController()
    let answer!: (r: Response) => void
    const { calls, fetchFn } = sonioxServer((c) => c.method === 'POST' && c.url.endsWith('/transcriptions') ? new Promise<Response>((done) => { answer = done }) as unknown as Response : undefined)
    const reading = ADAPTERS.soniox(request(fetchFn, { signal: stop.signal }))
    await vi.waitFor(() => expect(calls).toHaveLength(2))
    stop.abort()
    await expect(reading).rejects.toBe(stop.signal.reason)
    expect(deleted(calls)).toEqual([])
    answer(json({ id: 't9' }, 201))
    await sonioxCleanups()
    expect(deleted(calls)).toEqual(['/transcriptions/t9', '/files/f1'])
  })
  it('Soniox reads a job the docs call failed', async () => {
    const { fetchFn } = sonioxServer((c) => c.method === 'GET' ? json({ status: 'failed', error_type: 'invalid_audio_file' }) : undefined)
    await expect(ADAPTERS.soniox(request(fetchFn))).rejects.toMatchObject({ kind: 'audio' })
  })
  it('Soniox deletes what it made when a step fails', async () => {
    const { calls, fetchFn } = sonioxServer((c) => c.method === 'GET' ? json({ status: 'error', error_type: 'invalid_audio_file' }) : undefined)
    await expect(ADAPTERS.soniox(request(fetchFn))).rejects.toMatchObject({ kind: 'audio' })
    await vi.waitFor(() => expect(deleted(calls)).toEqual(['/transcriptions/t1', '/files/f1']))
    const create = sonioxServer((c) => c.method === 'POST' && c.url.endsWith('/transcriptions') ? json({}, 500) : undefined)
    await expect(ADAPTERS.soniox(request(create.fetchFn))).rejects.toMatchObject({ kind: 'unavailable' })
    await vi.waitFor(() => expect(deleted(create.calls)).toEqual(['/files/f1']))
  })
  it('Soniox still deletes an upload answered after the caller gave up', async () => {
    const stop = new AbortController()
    let answer!: (r: Response) => void
    const { calls, fetchFn } = fake((c) => c.method === 'DELETE' ? new Response(null, { status: 204 }) : new Promise<Response>((done) => { answer = done }))
    const reading = ADAPTERS.soniox(request(fetchFn, { signal: stop.signal }))
    stop.abort()
    await expect(reading).rejects.toBe(stop.signal.reason)
    answer(json({ id: 'f9' }, 201))
    await vi.waitFor(() => expect(deleted(calls)).toEqual(['/files/f9']))
  })
})

describe('languages', () => {
  it('knows what each service documents', () => {
    expect([speaks('assemblyai', ['hi', 'en']), speaks('assemblyai', ['pl', 'en']), speaks('assemblyai', [])]).toEqual([true, false, true])
    expect([speaks('deepgram', ['de', 'en']), speaks('deepgram', ['ur', 'en']), speaks('deepgram', ['so', 'en']), speaks('deepgram', ['la', 'en'])]).toEqual([true, true, false, false])
    expect([speaks('soniox', ['pa', 'en']), speaks('soniox', ['la', 'en'])]).toEqual([true, false])
    expect([speaks('openai', ['la', 'en']), speaks('elevenlabs', ['la', 'en'])]).toEqual([true, true])
  })
  it('AssemblyAI is not steered when it lacks the main language', async () => {
    const { calls, fetchFn } = fake(() => json({ text: 'a' }))
    await ADAPTERS.assemblyai(request(fetchFn, { languages: ['pl', 'en'] }))
    expect(JSON.parse(await calls[0].body.get('config').text())).toEqual({ timestamps: true })
  })
  it('Deepgram asks for a language multi lacks by itself', async () => {
    const { calls, fetchFn } = fake(() => json({}))
    await ADAPTERS.deepgram(request(fetchFn, { languages: ['ur', 'en'] }))
    expect(calls[0].url).toContain('language=ur&')
    expect(calls[0].url).not.toContain('language_hint')
  })
})

describe('errors', () => {
  const cases: Array<[SpeechVendor, number, unknown, string]> = [
    ['assemblyai', 401, { title: 'Unauthorized' }, 'key'],
    ['assemblyai', 400, { detail: 'Your current account balance is negative. Please top up to continue using the API.' }, 'credit'],
    ['assemblyai', 402, {}, 'credit'],
    ['assemblyai', 429, {}, 'rate'],
    ['assemblyai', 503, { title: 'Capacity Exceeded' }, 'unavailable'],
    ['assemblyai', 400, { title: 'Audio Too Short' }, 'audio'],
    ['assemblyai', 400, { title: 'Bad Request', detail: 'language_codes' }, 'unavailable'],
    ['deepgram', 401, { err_code: 'INVALID_AUTH' }, 'key'],
    ['deepgram', 402, { err_code: 'ASR_PAYMENT_REQUIRED' }, 'credit'],
    ['deepgram', 429, {}, 'rate'],
    ['deepgram', 504, {}, 'unavailable'],
    ['deepgram', 400, { err_code: 'Bad Request' }, 'audio'],
    ['deepgram', 400, { err_code: 'INVALID_QUERY_PARAMETER' }, 'unavailable'],
    ['elevenlabs', 401, { detail: { code: 'invalid_api_key' } }, 'key'],
    ['elevenlabs', 401, { detail: { status: 'quota_exceeded' } }, 'credit'],
    ['elevenlabs', 402, { detail: { code: 'insufficient_credits' } }, 'credit'],
    ['elevenlabs', 429, { detail: { code: 'system_busy' } }, 'rate'],
    ['elevenlabs', 500, {}, 'unavailable'],
    ['elevenlabs', 422, { detail: [] }, 'audio'],
    ['openai', 401, { error: {} }, 'key'],
    ['openai', 429, { error: { code: 'credit_balance_exhausted' } }, 'credit'],
    ['openai', 429, { error: { type: 'insufficient_quota', code: null } }, 'credit'],
    ['openai', 429, { error: { code: 'rate_limit_exceeded' } }, 'rate'],
    ['openai', 503, {}, 'unavailable'],
    ['openai', 400, { error: { param: 'file', code: 'invalid_value' } }, 'audio'],
    ['openai', 400, { error: { code: 'audio_too_short', message: 'Audio file is too short.' } }, 'audio'],
    ['openai', 400, { error: { param: 'languages', message: 'Unsupported language for this audio.' } }, 'unavailable'],
    ['openai', 400, { error: { param: 'model', code: 'model_not_found' } }, 'unavailable'],
    ['openai', 400, { error: {} }, 'unavailable'],
    ['elevenlabs', 400, { detail: { type: 'validation_error', code: 'invalid_audio' } }, 'audio'],
    ['elevenlabs', 400, { detail: { code: 'invalid_parameters', param: 'file' } }, 'audio'],
    ['elevenlabs', 400, { detail: { code: 'invalid_parameters', param: 'language_code' } }, 'unavailable'],
    ['soniox', 401, { error_type: 'unauthenticated' }, 'key'],
    ['soniox', 402, { error_type: 'organization_balance_exhausted' }, 'credit'],
    ['soniox', 429, { error_type: 'limit_exceeded' }, 'rate'],
    ['soniox', 500, {}, 'unavailable'],
    ['soniox', 400, { error_type: 'invalid_audio_file' }, 'audio'],
    ['soniox', 400, { error_type: 'invalid_request' }, 'unavailable'],
  ]
  it.each(cases)('%s %i %j is %s', async (vendor, status, body, kind) => {
    expect((await failure(vendor, json(body, status))).kind).toBe(kind)
  })
  it.each(SPEECH_VENDORS)('%s: Retry-After, an unreadable answer, a key no header can hold', async (vendor) => {
    expect((await failure(vendor, json({}, 429, { 'Retry-After': '7' }))).retryAfterMs).toBe(7000)
    expect((await failure(vendor, new Response('<html>'))).kind).toBe('unavailable')
    expect((await failure(vendor, json({}), { key: 'bad\nkey' })).kind).toBe('key')
  })
  it.each(SPEECH_VENDORS)('%s: network and timeout are unavailable, the caller giving up is passed on', async (vendor) => {
    const down = fake(() => { throw new TypeError(`fetch failed ${KEY}`) })
    const error = await ADAPTERS[vendor](request(down.fetchFn)).catch((e) => e)
    expect(error).toMatchObject({ kind: 'unavailable' })
    expect(error.message).not.toContain(KEY)
    const hang = fake((c) => new Promise<Response>((_, reject) => c.signal.addEventListener('abort', () => reject(c.signal.reason))))
    await expect(ADAPTERS[vendor](request(hang.fetchFn, { signal: AbortSignal.timeout(10) }))).rejects.toMatchObject({ kind: 'unavailable' })
    const stop = new AbortController()
    const reading = ADAPTERS[vendor](request(hang.fetchFn, { signal: stop.signal }))
    stop.abort()
    await expect(reading).rejects.toBe(stop.signal.reason)
  })
})
