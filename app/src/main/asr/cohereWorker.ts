import { createServer, type ServerResponse } from 'node:http'
import { OutputTruncated, TranscribeModel } from 'transcribe-cpp'

/**
 * cohere-server: Cohere Transcribe 2 Nano (transcribe.cpp, through its TypeScript bindings) behind the same small
 * HTTP API as whisper-server and parakeet-server, in a utility process of its own. The model stays loaded across
 * chunks, and asr/server.ts starts, checks and relaunches it like the other two.
 *   GET /            → ok, once the model is loaded
 *   POST /inference  → file (16 kHz mono wav), language (always), max_tokens
 *                    ← {"text": "...", "words": [{"text": "Hola", "start": 0.08, "end": 0.4}], "truncated": true when it hit max_tokens}
 * Arguments as parakeet-server takes them: -m MODEL --host H --port N [-t THREADS] [-ng]
 */
const arg = (name: string) => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : undefined }
const threads = Number(arg('-t') ?? 4)

const answer = (res: ServerResponse, status: number, body: unknown) => {
  res.statusCode = status
  res.setHeader('content-type', 'application/json')
  res.end(JSON.stringify(body))
}

async function main() {
  // -ng: the processor (Windows and Linux, as Parakeet: nobody measured Vulkan); else the graphics where there are some (Metal on a Mac)
  const model = await TranscribeModel.load(arg('-m')!, { backend: process.argv.includes('-ng') ? 'cpu' : 'auto' })
  process.stderr.write(`cohere_backend_init_gpu: using ${/^MTL/.test(model.backend) ? 'Metal' : /vulkan/i.test(model.backend) ? 'Vulkan' : 'CPU'} backend\n`)
  const server = createServer(async (req, res) => {
    if (req.method === 'GET' && req.url === '/') return void res.end('ok')
    if (req.method !== 'POST' || req.url !== '/inference') return answer(res, 404, { error: 'not found' })
    try {
      const parts: Buffer[] = []
      for await (const d of req) parts.push(d as Buffer)
      const form = await new Response(Buffer.concat(parts), { headers: { 'content-type': String(req.headers['content-type']) } }).formData()
      const file = form.get('file'), language = String(form.get('language') ?? '')
      if (!(file instanceof Blob) || !language) return answer(res, 400, { error: 'needs a file and a language' })
      // the wav Yogurt builds (transcribe.ts wavBytes): a 44-byte header, then 16-bit samples
      const wav = Buffer.from(await file.arrayBuffer())
      const pcm = new Float32Array((wav.length - 44) >> 1)
      for (let i = 0; i < pcm.length; i++) pcm[i] = wav.readInt16LE(44 + i * 2) / 32768
      // a session per request: its context is the token cap (a loop stops there, not at 512)
      const session = model.createSession({ nThreads: threads, nCtx: Number(form.get('max_tokens')) || 0 })
      try {
        const r = await session.run(pcm, { language, timestamps: 'word' })
        answer(res, 200, { text: r.text, words: r.words.map((w) => ({ text: w.text, start: w.t0Ms / 1000, end: w.t1Ms / 1000 })) })
      } catch (e) {
        if (e instanceof OutputTruncated) return answer(res, 200, { text: '', words: [], truncated: true })
        throw e
      } finally { session.dispose() }
    } catch (e) { answer(res, 500, { error: e instanceof Error ? e.message : String(e) }) }
  })
  server.listen(Number(arg('--port')), arg('--host') ?? '127.0.0.1')
}

main().catch((e) => { process.stderr.write(`cohere-server could not start: ${e instanceof Error ? e.message : String(e)}\n`); process.exit(1) })
