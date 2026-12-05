import { and, eq, lte, sql } from 'drizzle-orm'
import type { Sealed } from './client.ts'
import type { Db } from './db.ts'
import { createHits, shares } from './schema.ts'

/** what the app sends: sealed parts (client.ts) and an optional expiry */
export type ShareInput = { summary: Sealed; transcript: Sealed | null; expiresAt: number }
/** what anyone with the id gets: still sealed, and without the transcript, which has its own request */
export type ShareHead = { id: string; summary: Sealed; hasTranscript: boolean; expiresAt: number; createdAt: number; updatedAt: number }
export type Outcome = 'ok' | 'forbidden' | 'missing'

const live = (now: number) => sql`${shares.expiresAt} > ${now}`

export function createStore(db: Db) {
  /** the owner's hash matches: 'missing' for an expired share too, so it can't be revived */
  const owner = async (id: string, ownerHash: string, now: number): Promise<Outcome> => {
    const [r] = await db.select({ ownerHash: shares.ownerHash }).from(shares).where(and(eq(shares.id, id), live(now)))
    return !r ? 'missing' : r.ownerHash === ownerHash ? 'ok' : 'forbidden'
  }
  return {
    /** whether this token owns the share, before anything it sent is read */
    owns: owner,
    async create(s: ShareInput, id: string, ownerHash: string, now: number) {
      await db.insert(shares).values({ id, ownerHash, ...s, createdAt: now, updatedAt: now })
    },
    async head(id: string, now: number): Promise<ShareHead | null> {
      const [r] = await db.select({ id: shares.id, summary: shares.summary, hasTranscript: sql<boolean>`${shares.transcript} is not null`, expiresAt: shares.expiresAt, createdAt: shares.createdAt, updatedAt: shares.updatedAt })
        .from(shares).where(and(eq(shares.id, id), live(now)))
      return r ?? null
    },
    async transcript(id: string, now: number): Promise<Sealed | null> {
      const [r] = await db.select({ t: shares.transcript }).from(shares).where(and(eq(shares.id, id), live(now)))
      return r?.t ?? null
    },
    /** the owner replaces what's shared; a part left out stays as it was, transcript null stops sharing it */
    async update(id: string, s: Partial<ShareInput>, ownerHash: string, now: number): Promise<Outcome> {
      const o = await owner(id, ownerHash, now)
      if (o !== 'ok') return o
      await db.update(shares).set({ ...s, updatedAt: now }).where(and(eq(shares.id, id), eq(shares.ownerHash, ownerHash)))
      return o
    },
    async remove(id: string, ownerHash: string, now: number): Promise<Outcome> {
      const o = await owner(id, ownerHash, now)
      if (o === 'ok') await db.delete(shares).where(and(eq(shares.id, id), eq(shares.ownerHash, ownerHash)))
      return o
    },
    /** taking down a reported link without its owner token (admin script only) */
    async adminRemove(id: string): Promise<boolean> {
      return (await db.delete(shares).where(eq(shares.id, id)).returning({ id: shares.id })).length > 0
    },
    /** expired shares, gone for good; old rate-limit counts too. Returns how many shares went */
    async sweep(now: number): Promise<number> {
      await db.delete(createHits).where(lte(createHits.hour, Math.floor(now / 3_600_000) - 2))
      return (await db.delete(shares).where(lte(shares.expiresAt, now)).returning({ id: shares.id })).length
    },
    /** counts a create from this address in the current hour; returns the count so far */
    async hit(ip: string, now: number): Promise<number> {
      const hour = Math.floor(now / 3_600_000)
      const [r] = await db.insert(createHits).values({ ip, hour, n: 1 })
        .onConflictDoUpdate({ target: [createHits.ip, createHits.hour], set: { n: sql`${createHits.n} + 1` } }).returning({ n: createHits.n })
      return r.n
    },
  }
}
export type Store = ReturnType<typeof createStore>
