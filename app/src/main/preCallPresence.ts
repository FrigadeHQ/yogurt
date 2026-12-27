import { micPids, type Prompt } from './detect'
import type { Reading } from './detectSignals'
import { kindFor, watchIds, type Watch } from './callNames'
import { readCall } from './callNames/parse'

const normalize = (name: string) => name.normalize('NFKC').trim().toLocaleLowerCase()

/**
 * Only a fresh reading of the joined call that shows someone besides the user can advance an accepted countdown.
 * `note` gets what each reading gave, in counts only, so a log can say why a countdown waited for the clock.
 */
export function createPreCallPresence(watch: Watch, now: () => number, myNames: () => string[], note?: (state: string) => void) {
  let current = '', generation = 0, othersAt = -Infinity
  let reader: ReturnType<Watch> | undefined
  const stop = () => { generation++; reader?.stop(); reader = undefined; current = ''; othersAt = -Infinity }
  return {
    stop,
    present: () => now() - othersAt < 5000,
    update(call: Prompt | null, reading: Reading) {
      const app = call?.app
      if (!app) { if (current) stop(); return }
      const ids = watchIds(app), pids = micPids(reading.micApps, reading.runningApps, app)
      const key = JSON.stringify([app, pids])
      if (key === current) return
      stop()
      if (!ids.length) { note?.('app-not-read'); return }
      current = key
      const mine = generation
      try {
        reader = watch(ids, line => {
          if (mine !== generation) return
          othersAt = -Infinity
          if (line.error || line.hidden || !line.app || !ids.includes(line.app) || !line.windows) { note?.(line.hidden ? 'window-hidden' : `unread=${(line.error ?? 'no-window').split(/[\s(]/)[0]}`); return }
          if (!Number.isFinite(line.t) || now() - line.t < 0 || now() - line.t >= 5000) { note?.('stale'); return }
          const kind = kindFor(line.app, line.windows, app)
          if (!kind) return
          const r = readCall(kind, line.windows, { myNames: myNames() })
          const self = r.me && normalize(r.me)
          // A browser call's lobby lists people too, so there only a live speaker mark on someone else proves the joined call.
          const names = new Set((kind === 'meet' ? r.speaking : r.participants).map(normalize))
          // A call app's own window lists only the people in the call. Most say which one is the user only with their
          // participants list open, so two different names are the user and someone else, whichever is which.
          const others = self ? [...names].some(name => name !== self) : kind !== 'meet' && names.size >= 2
          if (others) othersAt = now()
          note?.(`${kind} seen=${names.size} me=${self ? 'known' : 'unknown'} others=${others ? 'yes' : 'no'}`)
        }, pids.length ? pids : undefined)
      } catch { stop() }
    },
  }
}
