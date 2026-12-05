import { join } from 'node:path'
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core'

export type Db = PgDatabase<PgQueryResultHKT>

/** the generated SQL migrations (drizzle/), next to package.json */
export const migrationsFolder = (): string => process.env.SHARE_MIGRATIONS ?? join(import.meta.dirname, '../drizzle')

/**
 * The database, migrated: any Postgres at DATABASE_URL (Neon, Supabase, RDS, your own), or, without one, Postgres
 * in-process (PGlite) in a folder (local runs) or in memory (tests).
 */
export async function openDb(url = process.env.DATABASE_URL, dir = process.env.SHARE_DATA_DIR): Promise<Db> {
  if (url) {
    const { Pool } = (await import('pg')).default
    const { drizzle } = await import('drizzle-orm/node-postgres')
    const { migrate } = await import('drizzle-orm/node-postgres/migrator')
    const db = drizzle(new Pool({ connectionString: url, max: 10 }))
    await migrate(db, { migrationsFolder: migrationsFolder() })
    return db as unknown as Db
  }
  const { PGlite } = await import('@electric-sql/pglite')
  const { drizzle } = await import('drizzle-orm/pglite')
  const { migrate } = await import('drizzle-orm/pglite/migrator')
  const db = drizzle(new PGlite(dir))
  await migrate(db, { migrationsFolder: migrationsFolder() })
  return db as unknown as Db
}
