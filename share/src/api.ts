import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { cors } from 'hono/cors'
import type { Sealed } from './client'
import { hashToken, newId, newOwnerToken } from './ids'
import type { ShareInput, Store } from './store'

/** a sealed part as sent: base64url only, under max characters. Its contents can't be checked: the server can't open it */
function sealed(v: unknown, max: number): Sealed | null {
  if (!v || typeof v !== 'object') return null
  const { iv, data } = v as Record<string, unknown>
  const b64 = (s: unknown, n: number): s is string => typeof s === 'string' && s.length > 0 && s.length <= n && /^[A-Za-z0-9_-]+$/.test(s)
  return b64(iv, 16) && b64(data, max) ? { iv, data } : null
}

/** expiry: a time in the future, or null for none */
const expiry = (v: unknown, now: number): number | null | undefined =>
  v === null ? null : typeof v === 'number' && Number.isFinite(v) && v > now ? Math.round(v) : undefined

export type ApiOptions = {
  /** largest summary and transcript, in base64url characters */
  maxSummary?: number; maxTranscript?: number
  /** creates per address per hour */
  perHour?: number
  now?: () => number
}

/**
 * The share API. Everything stored is sealed by the app (client.ts); the server keeps it, serves it and deletes it
 * when it expires or its owner stops sharing. Nothing here can read a meeting.
 */
export function createApi(store: Store, o: ApiOptions = {}) {
  const maxSummary = o.maxSummary ?? 2_000_000, maxTranscript = o.maxTranscript ?? 12_000_000
  const perHour = o.perHour ?? 60, now = o.now ?? Date.now
  const app = new Hono()
  // reading is for any viewer page; only the app writes, and it isn't a browser
  app.use('/v1/*', cors({ origin: '*', allowMethods: ['GET', 'POST', 'PUT', 'DELETE'], allowHeaders: ['content-type', 'authorization'] }))
  const limit = bodyLimit({ maxSize: maxSummary + maxTranscript + 4096, onError: (c) => c.json({ error: 'too large' }, 413) })
  const ip = (h: (n: string) => string | undefined) => h('x-forwarded-for')?.split(',')[0].trim() || h('x-real-ip') || 'unknown'
  const owner = (h: string | undefined) => hashToken(h?.startsWith('Bearer ') ? h.slice(7).trim() : '')
  const answer = (r: 'ok' | 'forbidden' | 'missing') => (r === 'ok' ? 204 : r === 'forbidden' ? 403 : 404) as 204 | 403 | 404
  const body = async (req: { json(): Promise<unknown> }) => (await req.json().catch(() => null)) as Record<string, unknown> | null

  app.get('/health', (c) => c.json({ ok: true }))

  app.post('/v1/shares', limit, async (c) => {
    const b = await body(c.req)
    const summary = sealed(b?.summary, maxSummary)
    const transcript = b?.transcript == null ? null : sealed(b.transcript, maxTranscript)
    const expiresAt = expiry(b?.expiresAt ?? null, now())
    if (!summary || transcript === null && b?.transcript != null || expiresAt === undefined) return c.json({ error: 'invalid' }, 400)
    if (await store.hit(ip((n) => c.req.header(n)), now()) > perHour) return c.json({ error: 'too many' }, 429)
    const id = newId(), ownerToken = newOwnerToken()
    await store.create({ summary, transcript, expiresAt } satisfies ShareInput, id, hashToken(ownerToken), now())
    return c.json({ id, ownerToken }, 201)
  })

  app.get('/v1/shares/:id', async (c) => {
    const s = await store.head(c.req.param('id'), now())
    return s ? c.json(s) : c.json({ error: 'not found' }, 404)
  })

  app.get('/v1/shares/:id/transcript', async (c) => {
    const t = await store.transcript(c.req.param('id'), now())
    return t ? c.json(t) : c.json({ error: 'not found' }, 404)
  })

  // the owner changes what's shared: any of summary, transcript (null stops sharing it), expiresAt (null: never)
  app.put('/v1/shares/:id', limit, async (c) => {
    const b = await body(c.req)
    if (!b) return c.json({ error: 'invalid' }, 400)
    const patch: Partial<ShareInput> = {}
    if ('summary' in b) { const s = sealed(b.summary, maxSummary); if (!s) return c.json({ error: 'invalid' }, 400); patch.summary = s }
    if ('transcript' in b) { const t = b.transcript === null ? null : sealed(b.transcript, maxTranscript); if (t === null && b.transcript !== null) return c.json({ error: 'invalid' }, 400); patch.transcript = t }
    if ('expiresAt' in b) { const e = expiry(b.expiresAt, now()); if (e === undefined) return c.json({ error: 'invalid' }, 400); patch.expiresAt = e }
    return c.body(null, answer(await store.update(c.req.param('id'), patch, owner(c.req.header('authorization')), now())))
  })

  app.delete('/v1/shares/:id', async (c) => c.body(null, answer(await store.remove(c.req.param('id'), owner(c.req.header('authorization')), now()))))

  return app
}
