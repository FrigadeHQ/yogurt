// The share server: `pnpm start`. DATABASE_URL (unset: a local database in SHARE_DATA_DIR or .data), PORT,
// SHARE_PROXY_HOPS (proxies in front that add X-Forwarded-For), SHARE_MAX_DAYS (longest a share lives)
import { serve } from '@hono/node-server'
import { createApi } from './api.ts'
import { openDb } from './db.ts'
import { createStore } from './store.ts'

const SWEEP_MS = 5 * 60_000
const env = process.env

// in production a missing database is a mistake, not a reason to keep shares in the container and lose them on restart
if (env.NODE_ENV === 'production' && !env.DATABASE_URL) { console.error('DATABASE_URL is not set'); process.exit(1) }
const store = createStore(await openDb(env.DATABASE_URL, env.SHARE_DATA_DIR ?? '.data'))
const port = Number(env.PORT ?? 3100)
const api = createApi(store, { proxyHops: Number(env.SHARE_PROXY_HOPS ?? 0), maxDays: Number(env.SHARE_MAX_DAYS ?? 365) })
serve({ fetch: api.fetch, port }, () => console.log(`share server on http://localhost:${port}`))
// expired shares are already invisible; this deletes them for good
// (at start too: a server that scales to zero between visits would otherwise never get to it)
const sweep = () => { store.sweep(Date.now()).then((n) => { if (n) console.log(`removed ${n} expired shares`) }, (e) => console.error('sweep failed', e.message)) }
sweep()
setInterval(sweep, SWEEP_MS)
