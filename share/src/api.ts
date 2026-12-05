import { getConnInfo } from '@hono/node-server/conninfo'
import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { cors } from 'hono/cors'
import type { Sealed } from './client.ts'
import { hashToken, newId, newOwnerToken } from './ids.ts'
import type { Outcome, ShareInput, Store } from './store.ts'

const DAY = 86_400_000

export type ApiOptions = {
  /** largest summary and transcript, in base64url characters */
  maxSummary?: number; maxTranscript?: number
  /** writes (create, change, delete) per address per hour */
  perHour?: number
  /** the longest a share lives; one sent without an expiry gets this */
  maxDays?: number
  /** proxies in front that append to X-Forwarded-For; 0 reads the connection's own address */
  proxyHops?: number
  now?: () => number
}

/**
 * The share API. Everything stored is sealed by the app (client.ts); the server keeps it, serves it and deletes it
 * when it expires or its owner stops sharing. Nothing here can read a meeting.
 */
export function createApi(store: Store, o: ApiOptions = {}) {
  const maxSummary = o.maxSummary ?? 300_000, maxTranscript = o.maxTranscript ?? 3_000_000
  const perHour = o.perHour ?? 60, maxMs = (o.maxDays ?? 365) * DAY, hops = o.proxyHops ?? 0, now = o.now ?? Date.now

  /** one sealed part: base64url only, a 96-bit IV, under max characters. Its contents can't be checked: the server can't open it */
  const sealed = (v: unknown, max: number): Sealed | null => {
    const { iv, data } = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
    const ok = (s: unknown, n: number): s is string => typeof s === 'string' && s.length > 0 && s.length <= n && /^[A-Za-z0-9_-]+$/.test(s)
    return ok(iv, 16) && iv.length === 16 && ok(data, max) ? { iv, data } : null
  }
  /** what a create or change sends; null when anything in it is wrong. Expiry: in the future and within maxDays; null is the longest */
  const parse = (b: unknown): Partial<ShareInput> | null => {
    if (!b || typeof b !== 'object' || Array.isArray(b)) return null
    const o = b as Record<string, unknown>, p: Partial<ShareInput> = {}, t = now()
    if ('summary' in o) { const s = sealed(o.summary, maxSummary); if (!s) return null; p.summary = s }
    if ('transcript' in o) { const s = o.transcript === null ? null : sealed(o.transcript, maxTranscript); if (s === null && o.transcript !== null) return null; p.transcript = s }
    if ('expiresAt' in o) {
      const e = o.expiresAt
      if (e === null) p.expiresAt = t + maxMs
      else if (typeof e === 'number' && Number.isFinite(e) && e > t && e <= t + maxMs) p.expiresAt = Math.round(e)
      else return null
    }
    return p
  }
  /** the client's address: the connection's, or the one the nearest trusted proxy saw (never the left end, which anyone can write) */
  const ip = (c: Context): string => {
    const forwarded = c.req.header('x-forwarded-for')?.split(',').map((s) => s.trim()) ?? []
    return (hops > 0 ? forwarded.at(-hops) : getConnInfo(c).remote.address) || 'unknown'
  }
  /** counts a write against the address, before any body is read; true when it's over the limit */
  const tooMany = async (c: Context) => (await store.hit(ip(c), now())) > perHour
  const owner = (c: Context) => { const h = c.req.header('authorization'); return hashToken(h?.startsWith('Bearer ') ? h.slice(7).trim() : '') }
  const answer = (r: Outcome) => ({ ok: 204, forbidden: 403, missing: 404 } as const)[r]
  const json = (c: Context) => c.req.json().catch(() => null)

  const app = new Hono()
  // nothing here may be cached: a share that was deleted or expired must be gone everywhere at once
  app.use('*', async (c, next) => { await next(); c.header('Cache-Control', 'no-store'); c.header('X-Content-Type-Options', 'nosniff') })
  // any viewer page may read; writing comes from the app, never from a web page
  app.use('/v1/*', cors({ origin: '*', allowMethods: ['GET'] }))
  const limit = bodyLimit({ maxSize: maxSummary + maxTranscript + 4096, onError: (c) => c.json({ error: 'too large' }, 413) })

  app.get('/health', (c) => c.json({ ok: true }))

  app.post('/v1/shares', limit, async (c) => {
    if (await tooMany(c)) return c.json({ error: 'too many' }, 429)
    const p = parse(await json(c))
    if (!p?.summary) return c.json({ error: 'invalid' }, 400)
    const id = newId(), ownerToken = newOwnerToken()
    await store.create({ transcript: null, expiresAt: now() + maxMs, ...p, summary: p.summary }, id, hashToken(ownerToken), now())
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

  // the owner changes what's shared: any of summary, transcript (null stops sharing it), expiresAt. The token is
  // checked before the body is read
  app.put('/v1/shares/:id', limit, async (c) => {
    if (await tooMany(c)) return c.json({ error: 'too many' }, 429)
    const id = c.req.param('id'), hash = owner(c), allowed = await store.owns(id, hash, now())
    if (allowed !== 'ok') return c.body(null, answer(allowed))
    const p = parse(await json(c))
    return p ? c.body(null, answer(await store.update(id, p, hash, now()))) : c.json({ error: 'invalid' }, 400)
  })

  app.delete('/v1/shares/:id', async (c) => {
    if (await tooMany(c)) return c.json({ error: 'too many' }, 429)
    return c.body(null, answer(await store.remove(c.req.param('id'), owner(c), now())))
  })

  return app
}
