import { readFileSync } from 'node:fs'
import { createServer, type ServerResponse } from 'node:http'
import { basename, join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { TINYASR_ENGINE, TINYASR_VAD, type TinyasrWord } from './tinyasr'

/**
 * tinyasr-server: TinyASR (WebAssembly, on the processor) behind the same small HTTP API as the other speech servers,
 * in a utility process of its own. asr/server.ts starts, checks and relaunches it.
 *   GET /            → ok, once the program is loaded
 *   POST /inference  → file (16 kHz mono wav), language (TinyASR's code), model (its file's name), beam (1: greedy, quick)
 *                    ← {"words": [{"text": "Hola", "start": 0.08, "end": 0.4, "join": true when no space goes before it}]}
 * Arguments: -m FOLDER --host H --port N. The folder has the program, the speech detector and the models, each loaded
 * from its .gz when it is first asked for.
 */
const arg = (name: string) => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : undefined }

/** a model takes about 90 MB: the two tracks of a meeting may be in different languages, more are let go */
const KEPT_MODELS = 2

type Exports = {
  memory: WebAssembly.Memory
  tinyasr_alloc(n: number): number
  tinyasr_dealloc(p: number, n: number): void
  tinyasr_load(asr: number, asrLen: number, vad: number, vadLen: number, err: number, errLen: number): number
  tinyasr_free(m: number): void
  tinyasr_file_new(m: number, lang: number, beam: number, err: number, errLen: number): number
  tinyasr_file_push(f: number, pcm: number, n: number): void
  tinyasr_file_finish(f: number): void
  tinyasr_file_next(f: number): number
  tinyasr_file_free(f: number): void
}

/** TinyASR's C API (include/tinyasr.h) for JavaScript. The memory can grow in any call, so views of it are never kept. */
export function loadTinyasr(folder: string) {
  // its one import is a clock
  const x = new WebAssembly.Instance(new WebAssembly.Module(readFileSync(join(folder, TINYASR_ENGINE))), { env: { now: () => performance.now() / 1000 } }).exports as unknown as Exports
  const vad = gunzipSync(readFileSync(join(folder, TINYASR_VAD)))
  /** runs with the bytes copied into its memory */
  const lend = <T>(bytes: Uint8Array, run: (p: number) => T): T => {
    const p = x.tinyasr_alloc(bytes.byteLength)
    if (!p) throw new Error('TinyASR is out of memory')
    new Uint8Array(x.memory.buffer).set(bytes, p)
    try { return run(p) } finally { x.tinyasr_dealloc(p, bytes.byteLength) }
  }
  const text = (p: number) => { const m = new Uint8Array(x.memory.buffer); return new TextDecoder().decode(m.subarray(p, m.indexOf(0, p))) }
  /** a call that gives 0 and writes why */
  const made = (call: (err: number, n: number) => number): number => lend(new Uint8Array(512), (err) => {
    const p = call(err, 512)
    if (!p) throw new Error(text(err) || 'TinyASR gave no reason')
    return p
  })
  /** file name → loaded model, the least recently used first */
  const models = new Map<string, number>()
  const model = (file: string): number => {
    let m = models.get(file)
    if (m === undefined) {
      for (const [old, p] of models) { if (models.size < KEPT_MODELS) break; x.tinyasr_free(p); models.delete(old) }
      const asr = gunzipSync(readFileSync(join(folder, basename(file))))
      m = lend(asr, (a) => lend(vad, (v) => made((err, n) => x.tinyasr_load(a, asr.length, v, vad.length, err, n))))
    }
    models.delete(file); models.set(file, m)
    return m
  }
  return {
    read(pcm: Float32Array, o: { model: string; language: string; beam: number }): TinyasrWord[] {
      const m = model(o.model)
      const f = lend(new TextEncoder().encode(`${o.language}\0`), (l) => made((err, n) => x.tinyasr_file_new(m, l, o.beam, err, n)))
      try {
        lend(new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength), (p) => x.tinyasr_file_push(f, p, pcm.length))
        x.tinyasr_file_finish(f)
        const words: TinyasrWord[] = []
        for (let r = x.tinyasr_file_next(f); r; r = x.tinyasr_file_next(f)) words.push(...JSON.parse(text(r)) as TinyasrWord[])
        return words
      } finally { x.tinyasr_file_free(f) }
    },
  }
}

const answer = (res: ServerResponse, status: number, body: unknown) => {
  res.statusCode = status
  res.setHeader('content-type', 'application/json')
  res.end(JSON.stringify(body))
}

function main() {
  const tiny = loadTinyasr(arg('-m')!)
  const server = createServer(async (req, res) => {
    if (req.method === 'GET' && req.url === '/') return void res.end('ok')
    if (req.method !== 'POST' || req.url !== '/inference') return answer(res, 404, { error: 'not found' })
    try {
      const parts: Buffer[] = []
      for await (const d of req) parts.push(d as Buffer)
      const form = await new Response(Buffer.concat(parts), { headers: { 'content-type': String(req.headers['content-type']) } }).formData()
      const file = form.get('file'), language = String(form.get('language') ?? ''), model = String(form.get('model') ?? '')
      if (!(file instanceof Blob) || !language || !model) return answer(res, 400, { error: 'needs a file, a language and a model' })
      // the wav Yogurt builds (transcribe.ts wavBytes): a 44-byte header, then 16-bit samples
      const wav = Buffer.from(await file.arrayBuffer())
      const pcm = new Float32Array((wav.length - 44) >> 1)
      for (let i = 0; i < pcm.length; i++) pcm[i] = wav.readInt16LE(44 + i * 2) / 32768
      answer(res, 200, { words: tiny.read(pcm, { model, language, beam: Number(form.get('beam')) || 0 }) })
    } catch (e) {
      answer(res, 500, { error: e instanceof Error ? e.message : String(e) })
      // the program itself broke off: its memory can't be trusted, so it goes and is started again
      if (e instanceof WebAssembly.RuntimeError) res.once('close', () => process.exit(1))
    }
  })
  server.listen(Number(arg('--port')), arg('--host') ?? '127.0.0.1')
}

// (a test loads this file for loadTinyasr alone)
if (arg('--port')) {
  try { main() } catch (e) { process.stderr.write(`tinyasr-server could not start: ${e instanceof Error ? e.message : String(e)}\n`); process.exit(1) }
}
