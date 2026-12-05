// Taking down a reported link without its owner token (the server can't read it, but can delete it):
//   pnpm admin remove <id>      (uses DATABASE_URL, or the local .data database)
import { openDb } from './db'
import { createStore } from './store'

export async function main(args: string[], env: Record<string, string | undefined> = process.env): Promise<string> {
  const [cmd, id] = args
  if (cmd !== 'remove' || !id || !/^[0-9A-Za-z]{22}$/.test(id)) return 'usage: pnpm admin remove <22-character share id>'
  const store = createStore(await openDb(env.DATABASE_URL, env.SHARE_DATA_DIR ?? '.data'))
  return (await store.adminRemove(id)) ? `removed ${id}` : `no share ${id}`
}

if (process.argv[1]?.endsWith('admin.ts')) void main(process.argv.slice(2)).then((s) => { console.log(s); process.exit(0) })
