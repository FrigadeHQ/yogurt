import { once } from 'node:events'
import { createServer, type RequestListener } from 'node:http'
import { afterEach, expect, it, vi } from 'vitest'
import { withLocalServer } from '../src/main/asr/localServer'
import { isLocalAsr } from '../src/shared/localAsr'

const chunk = { track: 'them' as const, startMs: 1200, samples: new Float32Array(16000).fill(0.5) }
const fallback = vi.fn(async () => [{ text: 'built in', track: chunk.track, startMs: 1200, endMs: 2200 }])
const http = createServer()
async function serve(handler: RequestListener, signal = new AbortController().signal) {
  http.on('request', handler)
  http.listen(0, '127.0.0.1')
  await once(http, 'listening')
  const address = http.address()
  if (!address || typeof address === 'string') throw new Error('No local server')
  return withLocalServer({ port: address.port, model: 'sensevoice' }, fallback, signal)
}
afterEach(() => {
  http.closeAllConnections()
  http.close()
  http.removeAllListeners('request')
  fallback.mockClear()
})

it('validates port and model in the main process', () => {
  expect(isLocalAsr({ port: 8000, model: 'sensevoice' })).toBe(true)
  for (const port of [0, 80, 1023, 65536, 8333.5, '8000', '8000@example.com']) {
    expect(isLocalAsr({ port, model: 'sensevoice' })).toBe(false)
  }
  for (const model of ['', null, 'bad\nname', 'a'.repeat(129)]) expect(isLocalAsr({ port: 8000, model })).toBe(false)
})

it('posts a WAV chunk without meeting details and keeps its speaker track and time', async () => {
  let request: { path?: string; method?: string; form: FormData } | undefined
  const read = await serve(async (req, res) => {
    const parts: Buffer[] = []
    for await (const part of req) parts.push(part)
    const body = new Response(Buffer.concat(parts), { headers: { 'Content-Type': req.headers['content-type']! } })
    request = { path: req.url, method: req.method, form: await body.formData() }
    res.end(JSON.stringify({ text: '  门店定制。 ' }))
  })
  expect(await read(chunk)).toEqual([{ text: '门店定制。', track: 'them', startMs: 1200, endMs: 2200 }])
  expect(request).toMatchObject({ path: '/v1/audio/transcriptions', method: 'POST' })
  const form = request!.form
  expect([...form.keys()].sort()).toEqual(['file', 'model', 'response_format'])
  expect(form.get('model')).toBe('sensevoice')
  expect(form.get('response_format')).toBe('json')
  const audio = form.get('file') as File
  expect(audio.name).toBe('audio.wav')
  expect(audio.type).toBe('audio/wav')
  const wav = Buffer.from(await audio.arrayBuffer())
  expect([wav.length, wav.toString('ascii', 0, 4), wav.readUInt32LE(24)]).toEqual([32044, 'RIFF', 16000])
  expect(fallback).not.toHaveBeenCalled()
})

it.each([307, 503, 'not json', '{}', 'x'.repeat(65537)])('falls back without redirecting or retrying a failed service (#%#)', async reply => {
  const paths: string[] = []
  const read = await serve((req, res) => {
    paths.push(req.url!)
    if (typeof reply === 'number') res.writeHead(reply, { Location: '/unexpected' }).end()
    else res.end(reply)
  })
  for (let i = 0; i < 2; i++) expect((await read(chunk))[0].text).toBe('built in')
  expect(paths).toEqual(['/v1/audio/transcriptions'])
  expect(fallback).toHaveBeenCalledTimes(2)
})

it('preserves silence and does not mistake it for a failure', async () => {
  const read = await serve((_req, res) => { res.end('{"text":""}') })
  expect(await read(chunk)).toEqual([])
  expect(fallback).not.toHaveBeenCalled()
})

it('cancels an in-flight request without falling back', async () => {
  const abort = new AbortController()
  const read = await serve(() => { abort.abort() }, abort.signal)
  expect(await read(chunk)).toEqual([])
  expect(await read(chunk)).toEqual([])
  expect(fallback).not.toHaveBeenCalled()
})
