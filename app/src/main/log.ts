import { appendFileSync, existsSync, mkdirSync, renameSync, statSync } from 'node:fs'
import { dirname } from 'node:path'
import { inspect } from 'node:util'

/** the slowest synchronous work since the watcher last looked, so a stall can say what it was */
let slowest: { what: string; ms: number } | undefined
/**
 * All of it since the watcher last looked, by what it was: how long in all, and how many times. A thousand quick
 * statements hold the thread as long as one slow one, and none of them is the slowest of anything. Kept only while a
 * watcher looks (it empties this at every look).
 */
let noted: Map<string, { ms: number; n: number }> | undefined
export function noteSlow(what: string, ms: number) {
  if (ms >= 20 && ms > (slowest?.ms ?? 0)) slowest = { what, ms }
  if (!noted) return
  const t = noted.get(what)
  if (t) { t.ms += ms; t.n++ } else noted.set(what, { ms, n: 1 })
}

const count = (n: number) => Math.round(n).toLocaleString('en-US')
const ms = (n: number) => `${count(n)} ms`
/** this thread's processor time, not the whole process's (Chromium's own threads would hide an idle main thread) */
const threadCpuMs = () => { const u = process.threadCpuUsage?.() ?? process.cpuUsage(); return (u.user + u.system) / 1000 }

/**
 * Measure how late the event loop runs a timer. Start fresh after a stall or system sleep. A late timer is only a freeze
 * when the thread was busy (processor time) or stuck in named work or paging; otherwise macOS held it back (App Nap).
 * Named work counts by its slowest piece and by all of it together: many quick statements that add up to half the
 * lateness held the thread just the same, and the line says which statement took the most in all, and how many times it ran.
 */
export function watchMainThread(activity: () => string, o = { cpuMs: threadCpuMs, faults: () => process.resourceUsage().majorPageFault }) {
  const interval = 50
  let due: number | undefined = performance.now() + interval
  let cpu = o.cpuMs(), faults = o.faults()
  const all = noted = new Map<string, { ms: number; n: number }>()
  const timer = setInterval(() => {
    const work = slowest
    slowest = undefined
    let total = 0, runs = 0, most: { what: string; ms: number; n: number } | undefined
    for (const [what, t] of all) { total += t.ms; runs += t.n; if (t.ms > (most?.ms ?? 0)) most = { what, ...t } }
    all.clear()
    const usedCpu = o.cpuMs() - cpu, paged = o.faults() - faults
    cpu += usedCpu; faults += paged
    if (due === undefined) return
    const now = performance.now(), late = now - due
    due = now + interval
    if (late <= 200) return
    // added after what the lines always said, and only when it says more than the slowest piece does
    const statements = most && runs > 1 && total >= 20 ? `; statements: ${count(runs)} took ${ms(total)}, most: ${most.what} ×${count(most.n)} ${ms(most.ms)}` : ''
    if (usedCpu < late / 2 && (work?.ms ?? 0) < late / 2 && total < late / 2 && paged < 100) {
      console.info('STALL', `timers ran ${ms(late)} late while the main thread was idle (cpu ${ms(usedCpu)}): held back by the system, not a freeze${statements}`, activity())
    } else {
      console.warn('STALL', `main thread blocked ${ms(late)} (cpu ${ms(usedCpu)})${paged >= 100 ? `, ${paged} pages read back from disk` : ''}${work ? `; slowest: ${work.what} ${ms(work.ms)}` : ''}${statements}`, activity())
    }
  }, interval)
  timer.unref()
  return {
    suspend: () => { due = undefined },
    resume: () => { due = performance.now() + interval },
    stop: () => { clearInterval(timer); if (noted === all) noted = undefined },
  }
}

/** One line per message: time, level, then the message (errors with their stack). */
export function logLine(level: string, args: unknown[], at = new Date()): string {
  return `${at.toISOString()} ${level} ${args.map((a) => (typeof a === 'string' ? a : a instanceof Error ? a.stack ?? String(a) : inspect(a, { depth: 3 }))).join(' ')}\n`
}

/** main.log's previous file, next to it (main.old.log) */
export const oldLogFile = (file: string): string => file.replace(/(\.log)?$/, '.old$1')

/**
 * Append, keeping the file under cap bytes: past it, the file becomes main.old.log (replacing the one before) and a new
 * one starts. Two files are kept, so a morning's trouble is still there in the afternoon (#156: dropping the older half
 * of one file lost it).
 */
export function writeLog(file: string, line: string, cap = 4_000_000) {
  mkdirSync(dirname(file), { recursive: true })
  // Windows refuses the rename while another program has main.old.log open: write on, and try again next line (#241)
  if (existsSync(file) && statSync(file).size + line.length > cap) try { renameSync(file, oldLogFile(file)) } catch { /* next line */ }
  appendFileSync(file, line)
}

/**
 * Warnings, errors and info (where a reply's time went) also go to a file in the profile (logs/main.log, and the one
 * before it, logs/main.old.log), so a problem on someone's computer can be looked at afterwards; nothing leaves the computer.
 */
export function logToFile(file: string) {
  for (const level of ['info', 'warn', 'error'] as const) {
    const original = console[level].bind(console)
    console[level] = (...args: unknown[]) => {
      original(...args)
      try { writeLog(file, logLine(level, args)) } catch { /* never let logging break the app */ }
    }
  }
}
