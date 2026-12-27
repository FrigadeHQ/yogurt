import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { logLine, noteSlow, oldLogFile, watchMainThread, writeLog } from '../src/main/log'
import { DatabaseSync } from 'node:sqlite'
import { timeQueries } from '../src/main/store'

it('reports each main thread stall once and ignores ordinary ticks and sleep', () => {
  vi.useFakeTimers()
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const activity = vi.fn(() => 'recording=true')
  let delay = 0
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => Date.now() + delay)
  const monitor = watchMainThread(activity, { cpuMs: () => delay, faults: () => 0 })
  try {
    vi.advanceTimersByTime(1000)
    delay += 100
    vi.advanceTimersToNextTimer()
    expect(activity).not.toHaveBeenCalled()
    delay += 1250
    vi.advanceTimersByTime(1000)
    expect(warn).toHaveBeenCalledExactlyOnceWith('STALL', 'main thread blocked 1,250 ms (cpu 1,250 ms)', 'recording=true')
    monitor.suspend()
    delay += 60_000
    vi.advanceTimersToNextTimer()
    monitor.resume()
    vi.advanceTimersByTime(1000)
    expect(warn).toHaveBeenCalledOnce()
    delay += 300
    vi.advanceTimersToNextTimer()
    expect(warn).toHaveBeenCalledTimes(2)
    expect(activity).toHaveBeenCalledTimes(2)
  } finally {
    monitor.stop()
    clock.mockRestore()
    warn.mockRestore()
    vi.useRealTimers()
  }
})

it('timers held back while the main thread sat idle (App Nap) are not called a stall', () => {
  vi.useFakeTimers()
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const info = vi.spyOn(console, 'info').mockImplementation(() => {})
  let delay = 0, cpu = 0
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => Date.now() + delay)
  const monitor = watchMainThread(() => 'recording=false', { cpuMs: () => cpu, faults: () => 0 })
  try {
    vi.advanceTimersByTime(1000)
    delay += 400_000; cpu += 30
    vi.advanceTimersToNextTimer()
    expect(warn).not.toHaveBeenCalled()
    expect(info).toHaveBeenCalledExactlyOnceWith('STALL', 'timers ran 400,000 ms late while the main thread was idle (cpu 30 ms): held back by the system, not a freeze', 'recording=false')
    // busy for as long as it was late: a real freeze
    delay += 2000; cpu += 1900
    vi.advanceTimersToNextTimer()
    expect(warn).toHaveBeenCalledExactlyOnceWith('STALL', 'main thread blocked 2,000 ms (cpu 1,900 ms)', 'recording=false')
  } finally { monitor.stop(); clock.mockRestore(); warn.mockRestore(); info.mockRestore(); vi.useRealTimers() }
})

it('a stall names the slowest synchronous work that ran in it, even when it waited rather than computed', () => {
  vi.useFakeTimers()
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  let delay = 0
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => Date.now() + delay)
  const monitor = watchMainThread(() => 'writing=true', { cpuMs: () => 0, faults: () => 0 })
  try {
    vi.advanceTimersByTime(1000)
    noteSlow('db SELECT a', 300)
    noteSlow('db SELECT b', 900)
    noteSlow('db SELECT c', 2)
    delay += 1000
    vi.advanceTimersToNextTimer()
    expect(warn).toHaveBeenCalledExactlyOnceWith('STALL', 'main thread blocked 1,000 ms (cpu 0 ms); slowest: db SELECT b 900 ms; statements: 3 took 1,202 ms, most: db SELECT b ×1 900 ms', 'writing=true')
    // what was noted is reported once
    delay += 1000
    vi.advanceTimersToNextTimer()
    expect(warn).toHaveBeenCalledOnce()
  } finally { monitor.stop(); clock.mockRestore(); warn.mockRestore(); vi.useRealTimers() }
})

/** a watcher on a clock the test moves: what it wrote, as [level, line] */
function watched(run: (o: { late(ms: number, cpu?: number): void; tick(): void; lines: Array<[string, string]> }) => void) {
  vi.useFakeTimers()
  const lines: Array<[string, string]> = []
  const warn = vi.spyOn(console, 'warn').mockImplementation((_tag, line) => { lines.push(['warn', line]) })
  const info = vi.spyOn(console, 'info').mockImplementation((_tag, line) => { lines.push(['info', line]) })
  let delay = 0, cpu = 0
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => Date.now() + delay)
  const monitor = watchMainThread(() => 'recording=false', { cpuMs: () => cpu, faults: () => 0 })
  try {
    vi.advanceTimersByTime(1000)
    run({ lines, tick: () => vi.advanceTimersToNextTimer(), late(ms, used = 0) { delay += ms; cpu += used; vi.advanceTimersToNextTimer() } })
  } finally { monitor.stop(); clock.mockRestore(); warn.mockRestore(); info.mockRestore(); vi.useRealTimers() }
}

it('many quick statements that add up to half the lateness are a freeze, though none of them is slow and the processor did little', () => watched(({ late, lines }) => {
  // each far under what would make it the slowest of anything
  for (let i = 0; i < 1500; i++) noteSlow('db SELECT * FROM segments WHERE meeting_id = ?', 2)
  for (let i = 0; i < 500; i++) noteSlow('db SELECT * FROM meetings WHERE id = ?', 1)
  late(6866, 2442)
  expect(lines).toEqual([['warn', 'main thread blocked 6,866 ms (cpu 2,442 ms); statements: 2,000 took 3,500 ms, most: db SELECT * FROM segments WHERE meeting_id = ? ×1,500 3,000 ms']])
}))

it('the statement named is the one that took the most in all, not the one that ran most often or the slowest once', () => watched(({ late, lines }) => {
  for (let i = 0; i < 400; i++) noteSlow('db SELECT often', 1)
  for (let i = 0; i < 30; i++) noteSlow('db SELECT most', 19)
  noteSlow('db SELECT once', 150)
  late(2000)
  expect(lines).toEqual([['warn', 'main thread blocked 2,000 ms (cpu 0 ms); slowest: db SELECT once 150 ms; statements: 431 took 1,120 ms, most: db SELECT most ×30 570 ms']])
}))

it('statements that add up to under half the lateness leave it held back by the system, and the line still says what they took', () => watched(({ late, lines }) => {
  for (let i = 0; i < 300; i++) noteSlow('db SELECT * FROM segments WHERE meeting_id = ?', 3)
  late(2000, 100)
  expect(lines).toEqual([['info', 'timers ran 2,000 ms late while the main thread was idle (cpu 100 ms): held back by the system, not a freeze; statements: 300 took 900 ms, most: db SELECT * FROM segments WHERE meeting_id = ? ×300 900 ms']])
  // right at half: a freeze
  for (let i = 0; i < 500; i++) noteSlow('db SELECT * FROM segments WHERE meeting_id = ?', 2)
  late(2000, 100)
  expect(lines[1]).toEqual(['warn', 'main thread blocked 2,000 ms (cpu 100 ms); statements: 500 took 1,000 ms, most: db SELECT * FROM segments WHERE meeting_id = ? ×500 1,000 ms'])
}))

it('only the statements since the watcher last looked count: earlier ones do not turn a later wait into a freeze', () => watched(({ late, tick, lines }) => {
  for (let i = 0; i < 1000; i++) noteSlow('db SELECT * FROM segments WHERE meeting_id = ?', 2)
  // on time: nothing is written, and what ran is let go
  tick()
  expect(lines).toEqual([])
  late(1000)
  expect(lines).toEqual([['info', 'timers ran 1,000 ms late while the main thread was idle (cpu 0 ms): held back by the system, not a freeze']])
  // and a freeze is written once: the look after it has nothing left of it
  for (let i = 0; i < 1000; i++) noteSlow('db SELECT * FROM segments WHERE meeting_id = ?', 2)
  late(1000)
  late(1000)
  expect(lines.slice(1)).toEqual([
    ['warn', 'main thread blocked 1,000 ms (cpu 0 ms); statements: 1,000 took 2,000 ms, most: db SELECT * FROM segments WHERE meeting_id = ? ×1,000 2,000 ms'],
    ['info', 'timers ran 1,000 ms late while the main thread was idle (cpu 0 ms): held back by the system, not a freeze'],
  ])
}))

it('the lines read as they did when nothing more is known: one statement, or next to no statement time', () => watched(({ late, lines }) => {
  noteSlow('db SELECT a', 900)
  late(1000)
  noteSlow('db SELECT a', 3); noteSlow('db SELECT b', 4)
  late(1000, 950)
  late(400_000, 30)
  expect(lines).toEqual([
    ['warn', 'main thread blocked 1,000 ms (cpu 0 ms); slowest: db SELECT a 900 ms'],
    ['warn', 'main thread blocked 1,000 ms (cpu 950 ms)'],
    ['info', 'timers ran 400,000 ms late while the main thread was idle (cpu 30 ms): held back by the system, not a freeze'],
  ])
}))

it('statements on a real database are counted by what they are, however many run', () => {
  const db = new DatabaseSync(':memory:')
  try {
    db.exec('CREATE TABLE meetings (id TEXT, title TEXT)')
    watched(({ late, lines }) => {
      // every statement takes 2 ms on the test's clock
      timeQueries(db, (what) => noteSlow(what, 2))
      const one = db.prepare('SELECT * FROM meetings WHERE id = ?')
      for (let i = 0; i < 400; i++) one.get(`meeting ${i}`)
      db.prepare("SELECT count(*) FROM meetings WHERE title = 'private words'").get()
      late(1200)
      expect(lines).toEqual([['warn', "main thread blocked 1,200 ms (cpu 0 ms); statements: 401 took 802 ms, most: db SELECT * FROM meetings WHERE id = ? ×400 800 ms"]])
    })
  } finally { db.close() }
})

it('every database statement is timed by its SQL, with no values in the label', () => {
  const seen: string[] = []
  const db = new DatabaseSync(':memory:')
  try {
    timeQueries(db, (what) => seen.push(what))
    db.exec('CREATE TABLE meetings (id TEXT, title TEXT)')
    db.prepare("SELECT * FROM meetings WHERE title = 'private words' AND id = ?").all('x')
    db.exec("UPDATE meetings SET title = 'secret' WHERE 0")
    expect(seen.slice(1)).toEqual(["db SELECT * FROM meetings WHERE title = '…' AND id = ?", "db UPDATE meetings SET title = '…' WHERE 0"])
  } finally { db.close() }
})

it('a log line has the time, the level and the error with its stack', () => {
  const line = logLine('error', ['web search failed', new Error('connect ECONNREFUSED')], new Date('2026-10-22T20:00:00Z'))
  expect(line).toMatch(/^2026-10-22T20:00:00.000Z error web search failed Error: connect ECONNREFUSED\n\s+at /)
})

it('the log file never grows past its cap', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'yogurt-log-')), 'main.log')
  writeFileSync(file, 'x'.repeat(900))
  writeLog(file, 'y'.repeat(200) + '\n', 1000)
  expect(statSync(file).size).toBeLessThanOrEqual(1000)
  expect(readFileSync(file, 'utf8').endsWith('y'.repeat(200) + '\n')).toBe(true)
})

// #156: the morning's reason for leaving the graphics card was gone from main.log by the afternoon
it('past its cap the whole file is kept as main.old.log, and only the one before that goes', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'yogurt-log-')), 'main.log')
  expect(oldLogFile(file)).toBe(file.replace(/main\.log$/, 'main.old.log'))
  writeFileSync(file, 'morning\n' + 'x'.repeat(990))
  writeLog(file, 'afternoon\n', 1000)
  expect(readFileSync(oldLogFile(file), 'utf8').startsWith('morning\n')).toBe(true)
  expect(readFileSync(file, 'utf8')).toBe('afternoon\n')
  writeLog(file, 'z'.repeat(995) + '\n', 1000)
  expect(readFileSync(oldLogFile(file), 'utf8')).toBe('afternoon\n')
  expect(existsSync(file)).toBe(true)
})
