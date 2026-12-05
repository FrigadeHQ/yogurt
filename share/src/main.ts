// The share server: `pnpm start` (PORT, DATABASE_URL; without DATABASE_URL a local database in SHARE_DATA_DIR or .data)
import { serve } from '@hono/node-server'
import { createApi } from './api'
import { openDb } from './db'
import { createStore } from './store'

const SWEEP_MS = 5 * 60_000

const store = createStore(await openDb(process.env.DATABASE_URL, process.env.SHARE_DATA_DIR ?? '.data'))
const port = Number(process.env.PORT ?? 3100)
serve({ fetch: createApi(store).fetch, port }, () => console.log(`share server on http://localhost:${port}`))
// expired shares are already invisible; this deletes them for good
setInterval(() => { store.sweep(Date.now()).then((n) => { if (n) console.log(`removed ${n} expired shares`) }, (e) => console.error('sweep failed', e)) }, SWEEP_MS)
