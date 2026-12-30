import { mkdtempSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { validateCatalog, type Catalog } from '@yogurt/picker'
import bundled from '../../catalog/catalog.json'
import licenses from '../../catalog/licenses.json'
import type { Chunk } from '../src/main/asr/chunker'
import { codeOf, engineFor } from '../src/main/asr/routes'
import { TINYASR_ENGINE, TINYASR_VAD, tinyasrSegments } from '../src/main/asr/tinyasr'
import { createTranscriber, TINYASR_FAILURES } from '../src/main/asr/transcribe'
import { modelFiles, modelsInUse } from '../src/main/models'
import { fakeDownloadDeps } from '../src/main/fake'
import { SetupController, type SetupDeps } from '../src/main/setup'
import { WHISPER_CODES } from '../src/shared/spoken'

const catalog = bundled as unknown as Catalog
const tiny = catalog.tinyasr!
const file = (url: string) => basename(new URL(url).pathname)
const modelOf = (code: string) => file(tiny.models.find((m) => m.languages.includes(code))!.url)

const servers: Server[] = []
beforeEach(() => { for (const k of ['info', 'warn'] as const) vi.spyOn(console, k).mockImplementation(() => {}) })
afterEach(async () => { vi.restoreAllMocks(); await Promise.all(servers.splice(0).map((s) => new Promise<void>((r) => s.close(() => r())))) })

/** a stand-in speech server: remembers each request's fields, answers what `reply` says (a number: that status) */
async function stub(reply: (fields: Record<string, string>) => unknown) {
  const seen: Record<string, string>[] = []
  const server = createServer((req, res) => {
    const parts: Buffer[] = []
    req.on('data', (d: Buffer) => parts.push(d))
    req.on('end', () => {
      const fields: Record<string, string> = {}
      for (const m of Buffer.concat(parts).toString('latin1').matchAll(/name="([^"]+)"(?!; filename)\r\n\r\n([^\r]*)\r\n/g)) fields[m[1]] = m[2]
      seen.push(fields)
      const a = reply(fields)
      if (typeof a === 'number') { res.statusCode = a; return void res.end('{}') }
      res.end(JSON.stringify(a))
    })
  })
  servers.push(server)
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  return { url: async () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`, seen }
}
const whisperSays = (text: string, language = 'english') => ({ detected_language: language, detected_language_probability: 0.99, segments: [{ start: 0.2, end: 2, text: ` ${text}`, avg_logprob: -0.1, no_speech_prob: 0.01 }] })
const tinySays = (text: string) => ({ words: text.split(' ').map((t, i) => ({ text: t, start: i * 0.3, end: i * 0.3 + 0.2 })) })
const chunk = (startMs: number, sec = 10): Chunk => ({ track: 'them', startMs, samples: new Float32Array(16000 * sec), clearMs: sec * 800 })

describe('TinyASR in the catalog', () => {
  it('is pinned to a commit with checksums, and no language is in two models', () => {
    for (const f of [tiny.engine, tiny.vad, ...tiny.models]) {
      expect(f.url).toMatch(/^https:\/\/raw\.githubusercontent\.com\/dkaraush\/tinyasr\/[a-f0-9]{40}\//)
      expect(f.sha256).toMatch(/^[a-f0-9]{64}$/)
    }
    expect([file(tiny.engine.url), file(tiny.vad.url)]).toEqual([TINYASR_ENGINE, TINYASR_VAD])
    const twice = { ...bundled, tinyasr: { ...bundled.tinyasr, models: [...bundled.tinyasr.models, bundled.tinyasr.models[0]] } }
    expect(validateCatalog(twice, licenses).ok).toBe(false)
  })
  it('names only languages Yogurt can be told', () => {
    for (const l of tiny.models.flatMap((m) => m.languages)) expect(WHISPER_CODES, l).toContain(l)
  })
})

describe("TinyASR's words as lines", () => {
  const texts = (words: Array<[string, boolean?]>) => tinyasrSegments(words.map(([text, join], i) => ({ text, start: i, end: i + 1, ...(join ? { join } : {}) }))).map((s) => s.text)
  it('is a line per sentence', () => {
    expect(texts([['Ask'], ['not.'], ['Why?']])).toEqual([' Ask not.', ' Why?'])
  })
  it('puts no spaces into Chinese, and still breaks it at the full stop', () => {
    expect(texts([['大'], ['家', true], ['好。', true], ['明', true], ['天。', true]])).toEqual([' 大家好。', '明天。'])
  })
  it('keeps a number in two pieces whole', () => {
    expect(texts([['3.'], ['5', true], ['percent.']])).toEqual([' 3.5 percent.'])
  })
  it('drops the "..." it ends an unfinished recording with, but not one in the middle', () => {
    expect(texts([['Well...'], ['ask'], ['not...']])).toEqual([' Well...', ' ask not'])
  })
  it('drops the second full stop after a Japanese one', () => {
    expect(texts([['舞い。.'], ['看板']])).toEqual([' 舞い。', ' 看板'])
  })
})

describe('who reads a track with lightweight transcription on', () => {
  it('TinyASR where it has the language, before everyone; the table as always otherwise', () => {
    expect(engineFor({ parakeet: true, cohere: true, tinyasr: true, language: 'es' }).engine).toBe('tinyasr')
    expect(engineFor({ parakeet: true, cohere: true, tinyasr: true, language: 'es', skip: 'tinyasr' }).engine).toBe('cohere')
    expect(engineFor({ parakeet: false, tinyasr: false, language: 'ca' }).engine).toBe('whisper')
  })
  it('knows the names whisper gives the languages TinyASR reads', () => {
    expect(['persian', 'Urdu', 'myanmar', 'nynorsk', 'hebrew'].map(codeOf)).toEqual(['fa', 'ur', 'my', 'nn', 'he'])
  })
})

describe('reading with TinyASR', () => {
  it('a picked language goes straight to it, told the language and its model; a quick reading is greedy', async () => {
    const w = await stub(() => whisperSays('no')), t = await stub(() => tinySays('أهلا بكم.'))
    const read = createTranscriber({ ...w, language: () => 'ar', tinyasr: { ...t, modelFor: (c) => modelOf(c) } })
    expect(await read(chunk(60_000))).toMatchObject([{ track: 'them', startMs: 60_000, text: 'أهلا بكم.' }])
    await read(chunk(70_000), { partial: true })
    expect(t.seen).toEqual([{ language: 'ar', model: 'ar.tzf.gz' }, { language: 'ar', model: 'ar.tzf.gz', beam: '1' }])
    expect(w.seen).toHaveLength(0)
  })
  it('asks for a model that is not there, once, and reads the rest of the meeting with it when it lands', async () => {
    const w = await stub(() => whisperSays('by whisper')), t = await stub(() => tinySays('by tiny'))
    let here = false
    const wanted: string[] = []
    const read = createTranscriber({ ...w, language: () => 'he', tinyasr: { ...t, modelFor: () => (here ? 'he.tzf.gz' : undefined), onWanted: (c) => wanted.push(c) } })
    expect((await read(chunk(0)))[0].text).toBe('by whisper')
    await read(chunk(10_000))
    here = true
    expect((await read(chunk(20_000)))[0].text).toBe('by tiny')
    expect(wanted).toEqual(['he'])
  })
  it('Multi-language: whisper hears the language, TinyASR reads that chunk and then the track', async () => {
    const w = await stub(() => whisperSays('hola a todos', 'spanish')), t = await stub(() => tinySays('Hola a todos.'))
    const read = createTranscriber({ ...w, tinyasr: { ...t, modelFor: (c) => modelOf(c) } })
    expect((await read(chunk(0)))[0].text).toBe('Hola a todos.')
    expect((await read(chunk(10_000)))[0].text).toBe('Hola a todos.')
    expect(w.seen).toHaveLength(1)
    expect(t.seen.map((f) => f.language)).toEqual(['es', 'es'])
  })
  it('no audio goes unread over a failure: whisper reads the chunk, and after two in a row the track', async () => {
    const w = await stub(() => whisperSays('by whisper')), t = await stub(() => 500)
    const failed: boolean[] = []
    const read = createTranscriber({ ...w, language: () => 'en', tinyasr: { ...t, modelFor: (c) => modelOf(c), onFailed: (f) => failed.push(f.never) } })
    for (let i = 0; i < 4; i++) expect((await read(chunk(i * 10_000)))[0].text).toBe('by whisper')
    expect(t.seen).toHaveLength(TINYASR_FAILURES)
    expect(failed).toEqual([true])
  })
})

describe('setup with lightweight transcription', () => {
  function setup(over: Partial<SetupDeps> = {}) {
    const asked: string[] = [], inner = fakeDownloadDeps({ stepMs: 0 }), root = over.modelsDir ?? mkdtempSync(join(tmpdir(), 'yogurt-setup-tiny-'))
    const c = new SetupController({
      getHardware: async () => ({ os: 'darwin', arch: 'arm64', cpuModel: 'Apple M1 Max', totalRamGB: 32, freeDiskGB: 500, gpu: { kind: 'unified', name: 'Apple M1 Max', vramGB: 24 } }),
      getCatalog: async () => catalog, modelsDir: root, sha256Override: 'FAKE', retryDelaysMs: [0, 0],
      download: { ...inner, download: async (url, ...rest) => { asked.push(file(url)); return inner.download(url, ...rest) } },
      parakeet: { off: () => null, wantsWhisper: () => false, quietPollMs: 1 }, ...over,
    })
    return { c, root, asked }
  }
  const LID = file(catalog.asr.find((a) => a.id === catalog.parakeet!.languageId)!.url)
  const BIG = [file(catalog.parakeet!.url), file(catalog.cohere!.url), file(catalog.asr[0].url)]

  it('off: nothing of TinyASR is downloaded', async () => {
    const { c, asked } = setup()
    await c.start(); await c.idle()
    expect(asked.filter((n) => n.includes('tzf') || n === TINYASR_ENGINE || n === TINYASR_VAD)).toEqual([])
    expect(c.installed()!.tinyasr).toBeUndefined()
  })
  it('on: its files and the small whisper are the only speech models downloaded', async () => {
    for (const os of ['darwin', 'win32'] as const) {
      const measure = vi.fn()
      const { c, asked } = setup({ lightweight: () => ({ language: 'ar' }), speed: { measure, load: () => undefined, save: () => {} },
        getHardware: async () => ({ os, arch: 'x64', cpuModel: 'x', totalRamGB: 16, freeDiskGB: 500, gpu: { kind: 'unified', name: 'x', vramGB: 8 } }) })
      await c.start(); await c.idle()
      expect(c.state.phase).toBe('ready')
      for (const f of [LID, TINYASR_ENGINE, TINYASR_VAD, 'ar.tzf.gz']) expect(asked, f).toContain(f)
      for (const f of BIG) expect(asked, f).not.toContain(f)
      expect(measure).not.toHaveBeenCalled()
      expect(basename(c.installed()!.asr)).toBe(LID)
      expect(c.installed()!.parakeet).toBeUndefined()
    }
  })
  it('switched on while running: the model comes at once, and languages that share one share its download', async () => {
    const { c, asked } = setup()
    await c.start(); await c.idle()
    c.wantTinyasr('es'); c.wantTinyasr('it'); c.wantTinyasr('ko'); c.wantTinyasr('ca')
    await c.idle()
    expect(asked.filter((n) => n.includes('tzf'))).toEqual([modelOf('es'), modelOf('ko')])
    expect(asked.filter((n) => n === TINYASR_ENGINE)).toHaveLength(1)
    expect(Object.keys(c.installed()!.tinyasr!.models).sort()).toEqual(['es', 'it', 'ko', 'pt'])
  })
  it('the bigger models can be removed after the next start with it on; TinyASR while it is off', async () => {
    const first = setup()
    await first.c.start(); await first.c.idle()
    first.c.wantTinyasr('en'); await first.c.idle()
    const parakeet = first.c.installed()!.parakeet!, en = first.c.installed()!.tinyasr!.models.en
    expect(modelsInUse(first.c.installed())).toContain(parakeet)
    expect(modelsInUse(first.c.installed())).not.toContain(en)
    const again = setup({ modelsDir: first.root, lightweight: () => ({ language: 'en' }) })
    await again.c.start(); await again.c.idle()
    expect(again.asked).toEqual([])
    expect(modelsInUse(again.c.installed(), undefined, true)).not.toContain(parakeet)
    expect(modelsInUse(again.c.installed(), undefined, true)).toContain(en)
  })
  it('its files are listed in Settings → Models by the languages they read', () => {
    expect(modelFiles(catalog).find((m) => m.file === join('tinyasr', modelOf('en')))?.name).toBe('TinyASR (English, Russian, Ukrainian)')
  })
})
