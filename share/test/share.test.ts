import { beforeEach, describe, expect, it } from 'vitest'
import { bucket, createApi } from '../src/api.ts'
import { newShareKey, open, parseLink, seal, shareLink, type SharedSummary, type SharedTranscript } from '../src/client.ts'
import { openDb, type Db } from '../src/db.ts'
import { createHits, shares } from '../src/schema.ts'
import { createStore, type Store } from '../src/store.ts'

const summary: SharedSummary = { v: 1, title: 'Weekly sync with Acme', startedAt: 1_794_000_000_000, durationMs: 34 * 60_000, people: ['Corinna Weber', 'Jonas Braun'], summary: '## Decisions\n- Ship the pilot on Thursday' }
const transcript: SharedTranscript = { v: 1, text: '**Corinna Weber** (0:01)\n\nLet us ship the pilot on Thursday.' }

let db: Db, store: Store, app: ReturnType<typeof createApi>, clock: number
const req = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
  app.request(path, { method, headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.0.0.1', ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
const owner = (token: string) => ({ authorization: `Bearer ${token}` })

/** what the app does: seal each part with a new key, post, keep the owner token, send the link */
async function share(o: { withTranscript?: boolean; expiresAt?: number | null } = {}) {
  const key = newShareKey()
  const r = await req('POST', '/v1/shares', { summary: await seal(key, 'summary', summary), ...(o.withTranscript !== false ? { transcript: await seal(key, 'transcript', transcript) } : {}), expiresAt: o.expiresAt ?? null })
  expect(r.status).toBe(201)
  const { id, ownerToken } = await r.json() as { id: string; ownerToken: string }
  return { id, ownerToken, key, link: shareLink('https://share.test/', id, key) }
}

beforeEach(async () => {
  clock = 1_800_000_000_000
  // PGlite in memory; CI also runs these against a real Postgres (SHARE_TEST_DATABASE_URL)
  db = await openDb(process.env.SHARE_TEST_DATABASE_URL, undefined)
  await db.delete(shares); await db.delete(createHits)
  store = createStore(db)
  app = createApi(store, { perHour: 10, maxSummary: 50_000, maxTranscript: 200_000, maxDays: 30, proxyHops: 1, now: () => clock })
})

describe('sealing a share', () => {
  it('opens with its key; a wrong key or a part served as the other fails', async () => {
    const key = newShareKey()
    const sealed = await seal(key, 'summary', summary)
    expect(await open(key, 'summary', sealed)).toEqual(summary)
    await expect(open(newShareKey(), 'summary', sealed)).rejects.toThrow()
    await expect(open(key, 'transcript', sealed)).rejects.toThrow()
  })
  it('puts the key after # in the link, and reads it back', () => {
    const key = newShareKey()
    const link = shareLink('https://yogurt.so', 'AbCdEfGhIjKlMnOpQrStUv', key)
    expect(link).toBe(`https://yogurt.so/s/AbCdEfGhIjKlMnOpQrStUv#${key}`)
    expect(parseLink(link)).toEqual({ id: 'AbCdEfGhIjKlMnOpQrStUv', key })
    expect(parseLink('https://yogurt.so/s/AbCdEfGhIjKlMnOpQrStUv')).toBeNull()
    // a page of the site that happens to end like an id is no share link
    expect(parseLink(`https://yogurt.so/AbCdEfGhIjKlMnOpQrStUv#${key}`)).toBeNull()
  })
})

describe('share API', () => {
  it('a viewer with the link reads the summary, and the transcript on its own request', async () => {
    const { link } = await share()
    const { id, key } = parseLink(link)!
    const head = await (await req('GET', `/v1/shares/${id}`)).json()
    expect(head).toMatchObject({ id, hasTranscript: true, expiresAt: clock + 30 * 86_400_000 })
    expect(head).not.toHaveProperty('transcript')
    expect(head).not.toHaveProperty('ownerHash')
    expect(await open(key, 'summary', head.summary)).toEqual(summary)
    expect(await open(key, 'transcript', await (await req('GET', `/v1/shares/${id}/transcript`)).json())).toEqual(transcript)
  })

  it('the database holds nothing readable: no title, names, summary or transcript, no key, no owner token', async () => {
    const { key, ownerToken } = await share()
    const stored = JSON.stringify(await db.select().from(shares))
    for (const plain of ['Acme', 'Corinna', 'Thursday', 'pilot', key, ownerToken]) expect(stored).not.toContain(plain)
  })

  it('only the owner token changes or stops a share', async () => {
    const { id, key, ownerToken } = await share()
    expect((await req('PUT', `/v1/shares/${id}`, { transcript: null }, owner('wrong'))).status).toBe(403)
    expect((await req('DELETE', `/v1/shares/${id}`, undefined, owner('wrong'))).status).toBe(403)
    // stop sharing the transcript, then change the summary
    expect((await req('PUT', `/v1/shares/${id}`, { transcript: null }, owner(ownerToken))).status).toBe(204)
    expect((await req('GET', `/v1/shares/${id}/transcript`)).status).toBe(404)
    const edited = { ...summary, summary: '## Decisions\n- Ship next week' }
    expect((await req('PUT', `/v1/shares/${id}`, { summary: await seal(key, 'summary', edited) }, owner(ownerToken))).status).toBe(204)
    const head = await (await req('GET', `/v1/shares/${id}`)).json()
    expect(head.hasTranscript).toBe(false)
    expect(await open(key, 'summary', head.summary)).toEqual(edited)
    expect((await req('DELETE', `/v1/shares/${id}`, undefined, owner(ownerToken))).status).toBe(204)
    expect((await req('GET', `/v1/shares/${id}`)).status).toBe(404)
  })

  it('a summary alone is fine: no transcript to fetch', async () => {
    const { id } = await share({ withTranscript: false })
    expect((await (await req('GET', `/v1/shares/${id}`)).json()).hasTranscript).toBe(false)
    expect((await req('GET', `/v1/shares/${id}/transcript`)).status).toBe(404)
  })

  it('an expired share is gone for viewers and its owner, then swept from the database', async () => {
    const { id, ownerToken } = await share({ expiresAt: clock + 60_000 })
    expect((await req('GET', `/v1/shares/${id}`)).status).toBe(200)
    clock += 60_001
    expect((await req('GET', `/v1/shares/${id}`)).status).toBe(404)
    expect((await req('PUT', `/v1/shares/${id}`, { expiresAt: null }, owner(ownerToken))).status).toBe(404)
    expect(await store.sweep(clock)).toBe(1)
    expect(await db.select().from(shares)).toHaveLength(0)
  })

  it('the owner can set or move the expiry; never in the past or past the longest a share lives', async () => {
    const { id, ownerToken } = await share()
    expect((await req('PUT', `/v1/shares/${id}`, { expiresAt: clock - 1 }, owner(ownerToken))).status).toBe(400)
    expect((await req('PUT', `/v1/shares/${id}`, { expiresAt: clock + 3_600_000 }, owner(ownerToken))).status).toBe(204)
    expect((await (await req('GET', `/v1/shares/${id}`)).json()).expiresAt).toBe(clock + 3_600_000)
    expect((await req('PUT', `/v1/shares/${id}`, { expiresAt: clock + 31 * 86_400_000 }, owner(ownerToken))).status).toBe(400)
    expect((await req('POST', '/v1/shares', { summary: { iv: 'aaaaaaaaaaaaaaaa', data: 'bbbb' }, expiresAt: clock - 5 })).status).toBe(400)
    expect((await req('POST', '/v1/shares', { summary: { iv: 'aaaaaaaaaaaaaaaa', data: 'bbbb' }, expiresAt: 1e300 })).status).toBe(400)
  })

  it('turns away what isn\'t a sealed part, and parts over the size limit', async () => {
    const as = (ip: string) => ({ 'x-forwarded-for': ip })
    expect((await req('POST', '/v1/shares', { summary: { title: 'plain text' } }, as('10.0.1.1'))).status).toBe(400)
    expect((await req('POST', '/v1/shares', { summary: { iv: 'aaaaaaaaaaaaaaaa', data: 'x'.repeat(50_001) } }, as('10.0.1.2'))).status).toBe(400)
    expect((await req('POST', '/v1/shares', { summary: { iv: 'aaaaaaaaaaaaaaaa', data: 'not base64!' } }, as('10.0.1.3'))).status).toBe(400)
    expect((await req('POST', '/v1/shares', 'just a string', as('10.0.1.4'))).status).toBe(400)
    const { id, ownerToken } = await share()
    expect((await req('PUT', `/v1/shares/${id}`, 'just a string', { ...owner(ownerToken), ...as('10.0.1.5') })).status).toBe(400)
  })

  it('limits writes per address, counted before anything is read; a made-up X-Forwarded-For doesn\'t get around it', async () => {
    const bad = { summary: { iv: 'abc', data: 'abc' } }
    // the client writes the left end; the proxy appends the real address on the right
    for (let i = 0; i < 10; i++) expect((await req('POST', '/v1/shares', bad, { 'x-forwarded-for': `1.1.1.${i}, 10.0.2.1` })).status).toBe(400)
    expect((await req('POST', '/v1/shares', bad, { 'x-forwarded-for': '9.9.9.9, 10.0.2.1' })).status).toBe(429)
    expect((await req('POST', '/v1/shares', bad, { 'x-forwarded-for': '10.0.2.2' })).status).toBe(400)
  })

  it('lets any page read, never write; nothing is cached', async () => {
    const { id } = await share()
    const read = await req('GET', `/v1/shares/${id}`, undefined, { origin: 'https://viewer.test' })
    expect(read.headers.get('access-control-allow-origin')).toBe('*')
    expect(read.headers.get('cache-control')).toBe('no-store')
    const preflight = await app.request('/v1/shares', { method: 'OPTIONS', headers: { origin: 'https://evil.test', 'access-control-request-method': 'POST' } })
    expect(preflight.headers.get('access-control-allow-methods')).toBe('GET')
  })

  // a page can POST text/plain cross-origin with no preflight: each visitor's browser would upload from its own address,
  // around the per-address limit. The app writes from Node, which sends no Origin, so any write with one is a web page
  it('refuses any write that comes from a web page', async () => {
    const { id, ownerToken } = await share()
    const page = { origin: 'https://evil.test', 'content-type': 'text/plain' }
    expect((await req('POST', '/v1/shares', { summary: await seal(newShareKey(), 'summary', summary) }, page)).status).toBe(403)
    expect((await req('PUT', `/v1/shares/${id}`, { expiresAt: null }, { ...owner(ownerToken), ...page })).status).toBe(403)
    expect((await req('DELETE', `/v1/shares/${id}`, undefined, { ...owner(ownerToken), ...page })).status).toBe(403)
    expect((await req('GET', `/v1/shares/${id}`, undefined, page)).status).toBe(200)
  })

  it('an id that could never be one is not found, without asking the database', async () => {
    for (const bad of ['abc%00def', 'short', 'x'.repeat(23), '..%2F..%2Fetc'])
      for (const path of [`/v1/shares/${bad}`, `/v1/shares/${bad}/transcript`]) expect((await req('GET', path)).status).toBe(404)
  })

  it('an address that is too long to be one, and the IPv6 addresses of one network, share a bucket', async () => {
    const bad = { summary: { iv: 'abc', data: 'abc' } }
    // one /64 is one household or server: rotating its addresses mustn't reset the limit
    for (let i = 0; i < 10; i++) expect((await req('POST', '/v1/shares', bad, { 'x-forwarded-for': `2001:db8:1:2::${i}` })).status).toBe(400)
    expect((await req('POST', '/v1/shares', bad, { 'x-forwarded-for': '2001:db8:1:2:ffff::1' })).status).toBe(429)
    expect((await req('POST', '/v1/shares', bad, { 'x-forwarded-for': '2001:db8:1:3::1' })).status).toBe(400)
  })

  it('groups addresses for the limit: IPv6 by /64, IPv4 written as IPv6 as itself, junk as one', () => {
    expect(bucket('2001:0db8:0001:0002:aaaa::1')).toBe(bucket('[2001:db8:1:2::9]'))
    expect(bucket('::ffff:10.0.0.1')).toBe('10.0.0.1')
    expect(bucket('::ffff:10.0.0.2')).not.toBe(bucket('::ffff:10.0.0.1'))
    expect(bucket('x'.repeat(60))).toBe('invalid')
  })

  it('answers health checks', async () => {
    expect(await (await req('GET', '/health')).json()).toEqual({ ok: true })
  })
})
