import type { DatabaseSync } from 'node:sqlite'

/** Every statement run on this database from here on, in full, each time it runs (a statement prepared once and run again counts again). */
export function statementsRun(db: DatabaseSync): string[] {
  const ran: string[] = [], prepare = db.prepare.bind(db)
  db.prepare = ((sql: string) => {
    const s = prepare(sql), text = sql.replace(/\s+/g, ' ').trim()
    const logged = <A extends unknown[], R>(call: (...a: A) => R) => (...a: A) => { ran.push(text); return call(...a) }
    return { run: logged(s.run.bind(s)), get: logged(s.get.bind(s)), all: logged(s.all.bind(s)), iterate: logged(s.iterate.bind(s)) }
  }) as unknown as DatabaseSync['prepare']
  return ran
}

/** the statements among them that go through transcript lines or library chunks without naming one meeting (or one row) */
export const acrossMeetings = (ran: string[]) => ran.filter((sql) => /\b(FROM|JOIN) (segments|library_chunks)\b/.test(sql) && !/\b(meeting_id|id) = \?/.test(sql))
/** the statements among them that read a meeting's transcript lines */
export const readingLines = (ran: string[]) => ran.filter((sql) => /\b(FROM|JOIN) segments\b/.test(sql))
/** the statements among them that read or remove library chunks */
export const readingChunks = (ran: string[]) => ran.filter((sql) => /\b(FROM|JOIN) library_chunks\b/.test(sql))
