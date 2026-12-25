import type { Engine } from '../engine'
import { docText, queryText, toVector } from './vectors'

/**
 * Conservative token estimator for embedding safety (2,048-token model context minus prefix/margin).
 * Never silently truncates tail text: oversized inputs are split in half and mean-pooled into a unit vector.
 */
const SAFE_MAX_TOKENS = 1500
const MIN_SPLIT_CHARS = 80
const CJK_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu
const OVERFLOW_ERR_RE = /too long|context|token|length|limit|exceed|overflow|input/i

export function estimateEmbedTokens(text: string): number {
  const cjk = text.match(CJK_RE)?.length ?? 0
  const rest = cjk ? text.replace(CJK_RE, ' ') : text
  const asciiChars = rest.trim().length
  return Math.ceil(cjk * 1.35 + asciiChars / 3.2) + 32
}

function splitInHalf(text: string): [string, string] {
  const mid = Math.floor(text.length / 2)
  // Prefer splitting near a newline or sentence punctuation around the midpoint.
  const windowStart = Math.max(20, mid - Math.floor(text.length * 0.2))
  const windowEnd = Math.min(text.length - 20, mid + Math.floor(text.length * 0.2))
  let splitAt = mid
  for (let i = mid; i >= windowStart; i--) {
    if (/[。\n！？!?；;.]/.test(text[i])) { splitAt = i + 1; break }
  }
  if (splitAt === mid) {
    for (let i = mid; i <= windowEnd; i++) {
      if (/[。\n！？!?；;.]/.test(text[i])) { splitAt = i + 1; break }
    }
  }
  const left = text.slice(0, splitAt).trim()
  const right = text.slice(splitAt).trim()
  if (!left || !right) {
    return [text.slice(0, mid).trim(), text.slice(mid).trim()]
  }
  return [left, right]
}

function averageNormalized(vectors: Float32Array[], weights: number[]): Float32Array {
  const dims = vectors[0].length
  const acc = new Float32Array(dims)
  for (let k = 0; k < vectors.length; k++) {
    const w = weights[k] || 1
    const v = vectors[k]
    for (let i = 0; i < dims; i++) acc[i] += v[i] * w
  }
  let norm = 0
  for (let i = 0; i < dims; i++) norm += acc[i] * acc[i]
  norm = Math.sqrt(norm) || 1
  for (let i = 0; i < dims; i++) acc[i] /= norm
  return acc
}

/**
 * The embedding model as the library needs it: through the notes model's worker (one thing at a time there), once it
 * is downloaded. model() names what made a vector (the model and the dims kept), so a new model means new vectors.
 */
export function createEmbedder(o: { engine: Pick<Engine, 'embed' | 'unloadEmbed'>; modelPath: () => string | undefined; id: string; dims: number }) {
  let used = false

  const embedOneSafe = async (path: string, text: string, depth = 0): Promise<Float32Array> => {
    if (estimateEmbedTokens(text) > SAFE_MAX_TOKENS && text.length >= MIN_SPLIT_CHARS * 2 && depth < 5) {
      const [left, right] = splitInHalf(text)
      const vl = await embedOneSafe(path, left, depth + 1)
      const vr = await embedOneSafe(path, right, depth + 1)
      return averageNormalized([vl, vr], [left.length, right.length])
    }
    try {
      const [raw] = await o.engine.embed(path, [text])
      return toVector(raw, o.dims)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (OVERFLOW_ERR_RE.test(msg) && text.length >= MIN_SPLIT_CHARS * 2 && depth < 5) {
        const [left, right] = splitInHalf(text)
        const vl = await embedOneSafe(path, left, depth + 1)
        const vr = await embedOneSafe(path, right, depth + 1)
        return averageNormalized([vl, vr], [left.length, right.length])
      }
      throw err
    }
  }

  const run = async (texts: string[]) => {
    const path = o.modelPath()
    if (!path) return undefined
    used = true
    const needsSplit = texts.some((t) => estimateEmbedTokens(t) > SAFE_MAX_TOKENS)
    if (!needsSplit) {
      try {
        return (await o.engine.embed(path, texts)).map((v) => toVector(v, o.dims))
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        if (!OVERFLOW_ERR_RE.test(msg)) throw err
      }
    }
    const out: Float32Array[] = []
    for (const t of texts) out.push(await embedOneSafe(path, t))
    return out
  }

  return {
    ready: () => !!o.modelPath(),
    model: () => `${o.id}@${o.dims}`,
    /** a question's vector; undefined before the model is in */
    query: async (q: string) => (await run([queryText(q)]))?.[0],
    /** pieces of meetings, each with its meeting's title */
    docs: (items: Array<{ title: string; text: string }>) => run(items.map((i) => docText(i.title, i.text))),
    /** let go with the notes model when the queue is idle (or a small Mac records) */
    async unload() { if (used) { used = false; await o.engine.unloadEmbed().catch((e) => console.error('letting the embedding model go failed', e)) } },
  }
}
export type Embedder = ReturnType<typeof createEmbedder>
