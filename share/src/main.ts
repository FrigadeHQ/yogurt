// The share server: `pnpm start`. DATABASE_URL (unset: a local database in SHARE_DATA_DIR or .data), PORT,
// SHARE_PROXY_HOPS (proxies in front that add X-Forwarded-For), SHARE_MAX_DAYS (longest a share lives)
import { serve } from '@hono/node-server'
import { createApi } from './api.ts'
import { openDb } from './db.ts'
import { createStore } from './store.ts'

const SWEEP_MS = 5 * 60_000
const env = process.env

const store = createStore(await openDb(env.DATABASE_URL, env.SHARE_DATA_DIR ?? '.data'))
const port = Number(env.PORT ?? 3100)
const api = createApi(store, { proxyHops: Number(env.SHARE_PROXY_HOPS ?? 0), maxDays: Number(env.SHARE_MAX_DAYS ?? 365) })
serve({ fetch: api.fetch, port }, () => console.log(`share server on http://localhost:${port}`))
// expired shares are already invisible; this deletes them for good
setInterval(() => { store.sweep(Date.now()).then((n) => { if (n) console.log(`removed ${n} expired shares`) }, (e) => console.error('sweep failed', e)) }, SWEEP_MS)
