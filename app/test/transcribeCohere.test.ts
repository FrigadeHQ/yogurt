import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { COHERE_FAILURES, COHERE_MIN_MS, cohereMaxTokens, createCohereReader, createTranscriber, leadIn, PARAKEET_LOCK_MS, unzeroed } from '../src/main/asr/transcribe'
import type { Chunk } from '../src/main/asr/chunker'

const servers: Server[] = []
afterEach(async () => { await Promise.all(servers.splice(0).map((s) => new Promise<void>((r) => s.close(() => r())))) })

/** a stand-in server: remembers each request's form fields and audio length, answers what `reply` says */
async function stub(reply: (n: number, fields: Record<string, string>) => unknown) {
  const seen: Array<{ fields: Record<string, string>; samples: number }> = []
  const server = createServer((req, res) => {
    const parts: Buffer[] = []
    req.on('data', (d: Buffer) => parts.push(d))
    req.on('end', () => {
      const body = Buffer.concat(parts)
      const fields: Record<string, string> = {}
      for (const m of body.toString('latin1').matchAll(/name="([^"]+)"(?!; filename)\r\n\r\n([^\r]*)\r\n/g)) fields[m[1]] = m[2]
      const riff = body.indexOf('RIFF')
      seen.push({ fields, samples: body.readUInt32LE(riff + 40) / 2 })
      res.setHeader('content-type', 'application/json')
      const answer = reply(seen.length - 1, fields) as { __status?: number }
      if (answer?.__status) res.statusCode = answer.__status
      res.end(JSON.stringify(answer))
    })
  })
  servers.push(server)
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  return { url: async () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`, seen }
}

const whisperSays = (text: string, language = 'english', prob = 0.99) => ({ language, detected_language: language, detected_language_probability: prob, segments: text ? [{ start: 0.2, end: 2, text: ` ${text}`, avg_logprob: -0.1, no_speech_prob: 0.01 }] : [] })
/** Parakeet's answer: sure tokens of one letter each, enough a second to read as sure */
const parakeetSays = (text: string) => ({ duration: 2, text, tokens: text.split(' ').flatMap((w) => [...w].map((piece, i) => (i ? piece : `▁${piece}`)))
  .map((piece, i) => ({ text: piece, start: i * 0.05, end: i * 0.05 + 0.04, logprob: -0.01 })) })
/** Cohere's answer: its words, a third of a second each from `at` */
const cohereSays = (text: string, at = 0) => ({ text, words: text.split(' ').map((w, i) => ({ text: w, start: at + i * 0.33, end: at + i * 0.33 + 0.3 })) })
const chunk = (track: 'me' | 'them', startMs: number, sec = 10): Chunk => ({ track, startMs, samples: new Float32Array(16000 * sec), clearMs: sec * 800 })
const quiet = () => { const a = vi.spyOn(console, 'warn').mockImplementation(() => {}); const b = vi.spyOn(console, 'info').mockImplementation(() => {}); return () => { a.mockRestore(); b.mockRestore() } }

describe("Cohere's reader", () => {
  it('is always told the language, and caps its tokens by the length of the audio', async () => {
    const co = await stub(() => cohereSays('Hola a todos.'))
    const r = await createCohereReader(co)(chunk('them', 60_000), 'es')
    expect(co.seen[0].fields.language).toBe('es')
    expect(Number(co.seen[0].fields.max_tokens)).toBe(cohereMaxTokens(10))
    expect(cohereMaxTokens(10)).toBeLessThan(200)
    expect(cohereMaxTokens(600)).toBe(512)
    expect(r).toMatchObject([{ track: 'them', startMs: 60_000, text: 'Hola a todos.' }])
    expect(r?.[0].words?.map((w) => w.text.trim())).toEqual(['Hola', 'a', 'todos.'])
  })
  it('joins Chinese and Japanese words without spaces', async () => {
    const co = await stub(() => ({ text: '大家好。', words: [{ text: '大家', start: 0, end: 0.4 }, { text: '好。', start: 0.4, end: 0.8 }] }))
    const r = await createCohereReader(co)(chunk('them', 0), 'zh')
    expect(r?.map((l) => l.text)).toEqual(['大家好。'])
  })
  it('a reading that ran into the token cap (a loop) gives nothing: null', async () => {
    const co = await stub(() => ({ ...cohereSays('sí sí sí sí'), truncated: true }))
    expect(await createCohereReader(co)(chunk('them', 0), 'es')).toBeNull()
  })
})

describe('Chinese and Japanese keep their punctuation and get a line per sentence', () => {
  /** Cohere's answer in a language written without spaces: the full text, and its words as they come (no punctuation,
   *  some characters missing), each word with its times */
  const unspacedSays = (text: string, words: Array<[string, number, number]>) => ({ text, words: words.map(([t, start, end]) => ({ text: t, start, end })) })

  it('Chinese: the text with its punctuation, timed by its words, broken at the full stop', async () => {
    // its words drop 。 and ！, and 润 (利润率 comes as 利, 率)
    const co = await stub(() => unspacedSays('利润率很低。今天讨论销售！', [
      ['利', 0, 0.2], ['率', 0.2, 0.4], ['很', 0.4, 0.5], ['低', 0.5, 0.7],
      ['今天', 1.0, 1.2], ['讨论', 1.2, 1.5], ['销售', 1.5, 1.9],
    ]))
    const r = await createCohereReader(co)(chunk('them', 60_000), 'zh')
    expect(r?.map((l) => l.text)).toEqual(['利润率很低。', '今天讨论销售！'])
    expect(r?.map((l) => [l.startMs, l.endMs])).toEqual([[60_000, 60_700], [61_000, 61_900]])
    expect(r?.map((l) => l.words?.map((w) => w.text).join(''))).toEqual(['利润率很低。', '今天讨论销售！'])
  })

  it('a sentence whose first characters were lost still starts its own line', async () => {
    const co = await stub(() => unspacedSays('很低。今天讨论。', [['很', 0, 0.2], ['低', 0.2, 0.4], ['讨论', 1.0, 1.3]]))
    const r = await createCohereReader(co)(chunk('them', 0), 'zh')
    expect(r?.map((l) => l.text)).toEqual(['很低。', '今天讨论。'])
  })

  it('keeps the spaces around Latin words in Chinese text', async () => {
    const co = await stub(() => unspacedSays('热销的Model 3很好。', [
      ['热', 0, 0.1], ['销', 0.1, 0.2], ['的', 0.2, 0.3], ['M', 0.3, 0.4], ['od', 0.4, 0.5], ['el', 0.5, 0.6],
      ['3', 0.7, 0.8], ['很', 0.8, 0.9], ['好', 0.9, 1.0],
    ]))
    const r = await createCohereReader(co)(chunk('them', 0), 'zh')
    expect(r?.map((l) => l.text)).toEqual(['热销的Model 3很好。'])
    // the word with the space in front carries it, so live words join with the space too
    expect(r?.[0].words?.map((w) => w.text)).toEqual(['热', '销', '的', 'M', 'od', 'el', ' 3', '很', '好。'])
  })

  it('Japanese is broken at 。！？ too', async () => {
    const co = await stub(() => unspacedSays('こんにちは。元気ですか？はい！', [
      ['こんにちは', 0, 0.6], ['元気', 0.8, 1.1], ['です', 1.1, 1.3], ['か', 1.3, 1.4], ['はい', 1.6, 1.9],
    ]))
    const r = await createCohereReader(co)(chunk('them', 0), 'ja')
    expect(r?.map((l) => l.text)).toEqual(['こんにちは。', '元気ですか？', 'はい！'])
    expect(r?.map((l) => [l.startMs, l.endMs])).toEqual([[0, 600], [800, 1400], [1600, 1900]])
  })

  it('a short chunk keeps only its own text, moved back onto the chunk\'s time', async () => {
    // 2.5 s of lead-in: the words said there go, and the text that belongs to them with them
    const co = await stub(() => unspacedSays('上一句。下一句。', [
      ['上一', 0.2, 0.5], ['句', 0.5, 0.7], ['下一', 2.7, 3.0], ['句', 3.0, 3.2],
    ]))
    const before = new Float32Array(16000 * 10).fill(0.1)
    const r = await createCohereReader(co)(chunk('them', 30_000, 1.5), 'zh', before)
    expect(r?.map((l) => l.text)).toEqual(['下一句。'])
    expect(r?.map((l) => [l.startMs, l.endMs])).toEqual([[30_200, 30_700]])
  })

  it('a short chunk whose lead-in was read back gives nothing (the text is not written twice)', async () => {
    const co = await stub(() => unspacedSays('上一句。', [['上一', 0.2, 0.5], ['句', 0.5, 0.7]]))
    const before = new Float32Array(16000 * 10).fill(0.1)
    expect(await createCohereReader(co)(chunk('them', 30_000, 1.5), 'zh', before)).toEqual([])
  })

  it('without word times the sentences still break, their times spread over the chunk', async () => {
    const co = await stub(() => ({ text: '第一句。第二句。', words: [] }))
    const r = await createCohereReader(co)(chunk('them', 0), 'zh')
    expect(r?.map((l) => l.text)).toEqual(['第一句。', '第二句。'])
    expect(r?.map((l) => [l.startMs, l.endMs])).toEqual([[0, 5000], [5000, 10_000]])
  })

  it('writes the half-width marks a model gives in Chinese as full-width ones', async () => {
    // Cohere writes , ? ! : ; ( ) half-width beside Chinese (sample: "还可以,但是呢?")
    const co = await stub(() => unspacedSays('还可以,但是呢?真的吗!注意:时间;开始(测试)。', [
      ['还', 0, 0.1], ['可以', 0.1, 0.3], ['但是', 0.4, 0.6], ['呢', 0.6, 0.7],
      ['真的', 0.9, 1.1], ['吗', 1.1, 1.2],
      ['注意', 1.3, 1.5], ['时间', 1.5, 1.7], ['开始', 1.8, 2.0], ['测试', 2.0, 2.2],
    ]))
    const r = await createCohereReader(co)(chunk('them', 0), 'zh')
    expect(r?.map((l) => l.text)).toEqual(['还可以，但是呢？', '真的吗！', '注意：时间；开始（测试）。'])
    expect(r?.map((l) => [l.startMs, l.endMs])).toEqual([[0, 700], [900, 1200], [1300, 2200]])
    expect(r?.map((l) => l.words?.map((w) => w.text).join(''))).toEqual(['还可以，但是呢？', '真的吗！', '注意：时间；开始（测试）。'])
  })

  it('leaves numbers, percentages and Latin text alone', async () => {
    const co = await stub(() => ({ text: '相比2023年15.5%的利润率,Model 3, OK.', words: [] }))
    const r = await createCohereReader(co)(chunk('them', 0), 'zh')
    expect(r?.map((l) => l.text)).toEqual(['相比2023年15.5%的利润率，Model 3, OK.'])
  })

  it('a Japanese comma becomes 、 rather than ，', async () => {
    const co = await stub(() => ({ text: 'はい,そうです。いいえ,ちがいます。', words: [] }))
    const r = await createCohereReader(co)(chunk('them', 0), 'ja')
    expect(r?.map((l) => l.text)).toEqual(['はい、そうです。', 'いいえ、ちがいます。'])
  })
})

describe('Cohere never gets digital silence', () => {
  // on all-zero audio Cohere makes up looping text in the language it was told; on -70 dBFS hiss it writes nothing
  it('exact zeros become a faint hiss, and sound is left as it is', () => {
    const s = new Float32Array(16000 * 2)
    s.fill(0.25, 16000)
    const u = unzeroed(s)
    expect(u.subarray(0, 16000).every((x) => x !== 0 && Math.abs(x) < 0.001)).toBe(true)
    expect(u.subarray(16000).every((x) => x === 0.25)).toBe(true)
    expect(s[0]).toBe(0)
  })
  it('padding and muted stretches reach cohere-server as hiss', async () => {
    let zeros = -1
    const co = await stub(() => ({ text: '', words: [] }))
    const fetchFn: typeof fetch = async (url, init) => {
      const wav = new Int16Array((await ((init!.body as FormData).get("file") as Blob).arrayBuffer()).slice(44))
      zeros = wav.filter((x) => x === 0).length
      return fetch(url, init)
    }
    await createCohereReader(co, { fetchFn })({ ...chunk('them', 0, 1.5), samples: new Float32Array(24000) }, 'nl')
    expect(zeros).toBe(0)
  })
})

describe('short chunks are merged to 4 s before Cohere', () => {
  it('a short chunk gets the audio before it on its track, and only its own words are kept', async () => {
    expect(COHERE_MIN_MS).toBe(4000)
    // 2.5 s of lead-in: Cohere's words in it ("antes") go, the rest move back onto the chunk's own time
    const co = await stub(() => ({ text: 'antes vale', words: [{ text: 'antes', start: 1.0, end: 1.6 }, { text: 'vale.', start: 2.7, end: 3.2 }] }))
    const before = new Float32Array(16000 * 10).fill(0.1)
    const r = await createCohereReader(co)(chunk('them', 30_000, 1.5), 'es', before)
    expect(co.seen[0].samples).toBe(16000 * 4)
    expect(r).toMatchObject([{ text: 'vale.', startMs: 30_200, endMs: 30_700 }])
  })
  it('with nothing before it, silence makes up the 4 s', () => {
    const m = leadIn(new Float32Array(16000).fill(0.5), undefined)
    expect(m.samples.length).toBe(16000 * 4)
    expect(m.leadS).toBe(3)
    expect(m.samples[0]).toBe(0)
    expect(m.samples.at(-1)).toBe(0.5)
  })
  it('a chunk of 4 s or more goes as it is', () => {
    const s = new Float32Array(16000 * 5)
    const m = leadIn(s, new Float32Array(16000))
    expect(m.samples).toBe(s)
    expect(m.leadS).toBe(0)
  })
})

describe('routing a track by its language', () => {
  it('a pinned Cohere language goes straight to Cohere, told that language: whisper and Parakeet are never asked', async () => {
    const w = await stub(() => whisperSays('never'))
    const pk = await stub(() => parakeetSays('never'))
    const co = await stub(() => cohereSays('Buenos días a todos.'))
    const engines: string[] = [], heard: string[] = []
    const tr = createTranscriber({ url: w.url, language: () => 'es', onLanguage: (_t, l) => heard.push(l), cohere: { url: co.url }, parakeet: { url: pk.url, onEngine: (t, e, why) => engines.push(`${t} ${e}: ${why}`) } })
    expect((await tr(chunk('them', 0))).map((l) => l.text)).toEqual(['Buenos días a todos.'])
    await tr(chunk('them', 12_000), { partial: true })
    expect(w.seen).toHaveLength(0)
    expect(pk.seen).toHaveLength(0)
    expect(co.seen.map((s) => s.fields.language)).toEqual(['es', 'es'])
    expect(engines).toEqual(['them cohere: Cohere knows es'])
    expect(heard).toEqual(['spanish'])
  })
  it('the pinned language wins over what is heard: Swedish pinned stays on Parakeet, English pinned goes to Cohere told English', async () => {
    const lid = await stub(() => whisperSays('hola', 'spanish'))
    const pk = await stub(() => parakeetSays('God morgon allihop.'))
    const co = await stub(() => cohereSays('Morning everyone.'))
    let pinned = 'sv'
    const tr = createTranscriber({ url: lid.url, language: () => pinned, cohere: { url: co.url }, parakeet: { url: pk.url, lid } })
    expect((await tr(chunk('me', 0))).map((l) => l.text)).toEqual(['God morgon allihop.'])
    expect(co.seen).toHaveLength(0)
    pinned = 'en'
    expect((await tr(chunk('me', 12_000))).map((l) => l.text)).toEqual(['Morning everyone.'])
    expect(co.seen.map((s) => s.fields.language)).toEqual(['en'])
    expect(lid.seen).toHaveLength(0)
  })
  it('Multi-language: whisper hears Spanish, and Cohere reads the track in Spanish from the first clear chunk', async () => {
    const lid = await stub(() => whisperSays('hola a todos empezamos', 'spanish', 0.97))
    const big = await stub(() => whisperSays('never'))
    const pk = await stub(() => parakeetSays('never'))
    const co = await stub(() => cohereSays('Hola a todos, empezamos.'))
    const tr = createTranscriber({ url: big.url, cohere: { url: co.url }, parakeet: { url: pk.url, lid } })
    expect((await tr(chunk('them', 0, 6))).map((l) => l.text)).toEqual(['Hola a todos, empezamos.'])
    await tr(chunk('them', 7000, 6))
    // locked on Spanish after 10 s: whisper is done with the track
    expect(PARAKEET_LOCK_MS).toBe(10_000)
    await tr(chunk('them', 14_000, 6))
    expect(lid.seen).toHaveLength(2)
    expect(pk.seen).toHaveLength(0)
    expect(big.seen).toHaveLength(0)
    expect(co.seen.map((s) => s.fields.language)).toEqual(['es', 'es', 'es'])
  })
  it('a Cohere language heard while Cohere is not downloaded yet: today\'s reader, and Cohere is asked for once', async () => {
    const pk = await stub(() => parakeetSays('Hallo zusammen.'))
    const wanted: string[] = []
    const tr = createTranscriber({ url: (await stub(() => whisperSays('never'))).url, language: () => 'de', wantCohere: () => wanted.push('asked'), parakeet: { url: pk.url } })
    expect((await tr(chunk('them', 0))).map((l) => l.text)).toEqual(['Hallo zusammen.'])
    await tr(chunk('me', 12_000))
    expect(wanted).toEqual(['asked'])
  })
  it('a loop on one chunk: the next reader in the table reads that chunk, and the track stays with Cohere', async () => {
    const restore = quiet()
    try {
      const w = await stub(() => whisperSays('はい、始めましょう', 'japanese'))
      const co = await stub((n) => (n === 0 ? { ...cohereSays('はい はい はい'), truncated: true } : cohereSays('次の議題です。')))
      const tr = createTranscriber({ url: w.url, language: () => 'ja', cohere: { url: co.url } })
      expect((await tr(chunk('them', 0))).map((l) => l.text)).toEqual(['はい、始めましょう'])
      expect(w.seen[0].fields.language).toBe('ja')
      expect((await tr(chunk('them', 12_000))).map((l) => l.text)).toEqual(['次の議題です。'])
    } finally { restore() }
  })
})

describe('cohere-server fails while a meeting runs', () => {
  it('the next reader takes each failed chunk, and after two failures in a row the track for the rest of the meeting', async () => {
    const restore = quiet()
    try {
      expect(COHERE_FAILURES).toBe(2)
      const pk = await stub(() => parakeetSays('Goedemorgen allemaal.'))
      const co = await stub(() => ({ __status: 500 }))
      const failed: Array<{ track: string; never: boolean }> = []
      const tr = createTranscriber({ url: (await stub(() => whisperSays('never'))).url, language: () => 'nl', cohere: { url: co.url, onFailed: (f) => failed.push({ track: f.track, never: f.never }) }, parakeet: { url: pk.url } })
      expect((await tr(chunk('them', 0))).map((l) => l.text)).toEqual(['Goedemorgen allemaal.'])
      expect(failed).toEqual([])
      await tr(chunk('them', 12_000))
      expect(failed).toEqual([{ track: 'them', never: true }])
      const asked = co.seen.length
      await tr(chunk('them', 24_000))
      expect(co.seen).toHaveLength(asked)
      expect(pk.seen).toHaveLength(3)
      // the other track still tries Cohere
      await tr(chunk('me', 36_000))
      expect(co.seen.length).toBeGreaterThan(asked)
    } finally { restore() }
  })
})
