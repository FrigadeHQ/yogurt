// Taking down a reported link without its owner token (the server can't read it, but it can delete it):
//   DATABASE_URL=postgres://... pnpm admin remove <id>        (add --local for the local .data database)
import { openDb } from './db.ts'
import { createStore } from './store.ts'

const [cmd, id, flag] = process.argv.slice(2)
const url = process.env.DATABASE_URL
if (cmd !== 'remove' || !id) { console.log('usage: DATABASE_URL=... pnpm admin remove <share id> [--local]'); process.exit(1) }
// without DATABASE_URL it would look in the local database, say "no share" and leave the real link up
if (!url && flag !== '--local') { console.log('set DATABASE_URL to the server\'s database (or pass --local)'); process.exit(1) }
console.log(`database: ${url ? new URL(url).host : 'local .data'}`)
const store = createStore(await openDb(url, process.env.SHARE_DATA_DIR ?? '.data'))
console.log((await store.adminRemove(id)) ? `removed ${id}` : `no share ${id}`)
process.exit(0)
