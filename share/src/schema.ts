import { bigint, index, integer, jsonb, pgTable, primaryKey, text } from 'drizzle-orm/pg-core'
import type { Sealed } from './client.ts'

/**
 * The database, as code. Change it here, then `pnpm db:generate` writes the next SQL migration into ./drizzle (commit
 * it); the server applies pending ones when it starts. Every part of a meeting is stored sealed (client.ts): the server never
 * has the key, so nothing here can be read without the link.
 */
export const shares = pgTable('shares', {
  id: text('id').primaryKey(),
  /** sha256 of the owner token: only the app that made the share can change or delete it */
  ownerHash: text('owner_hash').notNull(),
  summary: jsonb('summary').$type<Sealed>().notNull(),
  /** kept apart so the page loads without it; null when the person didn't share the transcript */
  transcript: jsonb('transcript').$type<Sealed>(),
  /** ms; every share has one (at most a year by default), so nothing stays on the server for ever */
  expiresAt: bigint('expires_at', { mode: 'number' }).notNull(),
  createdAt: bigint('created_at', { mode: 'number' }).notNull(),
  updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
}, (t) => [index('shares_expires_at').on(t.expiresAt)])

/** creates per address per hour (rate limit, kept in the database so several server processes share it) */
export const createHits = pgTable('create_hits', {
  ip: text('ip').notNull(),
  hour: bigint('hour', { mode: 'number' }).notNull(),
  n: integer('n').notNull(),
}, (t) => [primaryKey({ columns: [t.ip, t.hour] })])
