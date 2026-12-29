import { request } from 'node:http'
import type { LocalAsr } from '../../shared/localAsr'
import { wavBytes, type Transcribe } from './transcribe'

/** Direct loopback only. No proxy, redirects, meeting metadata or credentials. */
async function readLocal(server: LocalAsr, samples: Float32Array, signal: AbortSignal): Promise<string> {
  const form = new FormData()
  form.set('model', server.model)
  form.set('response_format', 'json')
  form.set('file', new Blob([new Uint8Array(wavBytes(samples))], { type: 'audio/wav' }), 'audio.wav')
  const body = new Response(form)
  const bytes = Buffer.from(await body.arrayBuffer())
  return new Promise((resolve, reject) => {
    const req = request({
      host: '127.0.0.1', port: server.port, path: '/v1/audio/transcriptions', method: 'POST', agent: false,
      headers: { 'Content-Type': body.headers.get('content-type')!, 'Content-Length': bytes.length },
      signal: AbortSignal.any([signal, AbortSignal.timeout(60_000)]),
    }, res => {
      res.on('error', reject)
      if (res.statusCode !== 200) { res.destroy(); reject(new Error('Transcription failed')); return }
      let json = ''
      res.setEncoding('utf8')
      res.on('data', text => {
        json += text
        if (json.length > 65536) res.destroy(new Error('Transcription too large'))
      })
      res.on('end', () => {
        try {
          const text = JSON.parse(json)?.text
          if (typeof text !== 'string') throw new Error('Missing transcription')
          resolve(text.trim())
        } catch (error) { reject(error) }
      })
    })
    req.on('error', reject)
    req.end(bytes)
  })
}

/** One failure switches the rest of this recording back to the built-in reader. */
export function withLocalServer(server: LocalAsr, fallback: Transcribe, signal: AbortSignal): Transcribe {
  let failed = false
  return async (chunk, opts) => {
    if (signal.aborted) return []
    if (!failed && !opts?.partial) {
      try {
        const text = await readLocal(server, chunk.samples, signal)
        if (!text || signal.aborted) return []
        return [{ text, track: chunk.track, startMs: chunk.startMs, endMs: chunk.startMs + Math.round(chunk.samples.length / 16) }]
      } catch { failed = true }
    }
    return signal.aborted ? [] : fallback(chunk, opts)
  }
}
