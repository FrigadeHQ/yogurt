import type { Meeting } from './store'
import { callAppName, callGone, callRunners, decide, ended, HUNG_UP_MS, windowGone, WINDOW_GONE_MS, type Prompt, type Signals } from './detect'
import type { Reading } from './detectSignals'

/** Everything the watcher needs from outside, so tests and fake mode can stand in */
export type WatchDeps = {
  /** owners: apps to ask whether they run, whatever is on the mic (the ones running a FaceTime call being recorded) */
  read(now: number, o?: { owners?: string[]; requireMic?: boolean }): Promise<Reading>
  now(): number
  active(): Meeting | null
  bindApp(id: string, app: string): Meeting | undefined
  /** offer to take notes */
  offer(p: Prompt): void
  /** Only when the person has opted in. */
  recordCall?(p: Prompt, current: () => boolean): Promise<void>
  automaticAtLaunch?: boolean
  /** the first run is set up (onboarding done): until then no call is offered, the mic and models may not be ready */
  ready?(): boolean
  /** ask whether to stop */
  askStop(m: Meeting): void
  /** take down whichever card is up */
  hide(): void
  /** ms both tracks have been quiet; capture plugs in later (0 until then) */
  silentMs?(): number
  /** stop the recording because its call ended (no question asked) */
  autoStop?(m: Meeting): void
  /** the "Stop recording when the call ends" setting; off or missing: ask instead */
  autoStopOn?(): boolean
  /** how long the call must be gone (CALL_GONE_MS unless fake mode says) */
  graceMs?: number
  /** the call names reader's view of the meeting's call window: null before a call window with people was seen; tab: a
   * browser's call tab, which another tab in front hides as well */
  callWindow?(meetingId: string): { goneMs: number; tab?: boolean } | null
  /** after a stop by the call window while the app still held the mic: `back` runs if that window shows the call again */
  lookForCall?(m: Meeting, back: () => void): void
}

const SNOOZE = 5 * 60_000

/** how long a call app must be off the mic before its call is over and the next one is offered again */
export const NEW_CALL_MS = 2 * 60_000

export class Watcher {
  readonly dismissed = new Set<string>()
  private shown: string | null = null // key of the start card, or 'stop'
  private busy = false
  private enabled = true
  private generation = 0
  private rec: { id: string; lastMic: number; snoozeUntil: number; /** the call app was on the mic during this recording */ seen: boolean; stopped: boolean; /** started without a call app (New note, the agenda): stopped by itself only once its call window is gone */ byHand: boolean; /** when the window-gone line last went to the log */ windowLogAt?: number; /** the app was off the mic at the last look */ offMic?: boolean; /** how long the window has been gone and the app off the mic at once */ bothMs?: number } | null = null

  /** call apps on the mic at the last look before recording: a recording started from the card belongs to that call */
  private idleMic = new Set<string>()
  private idleCall: { app: string; at: number } | null = null
  /** a recording was going at the last look */
  private wasRecording = false
  /**
   * The calls already offered, by app, with when the app last held the mic. Zoom lets go of the mic for a moment when a
   * headset changes or someone toggles mute, and the calendar event can end while the call goes on: none of that is a
   * new call. A call is over only after NEW_CALL_MS off the mic, so each call gets one offer, never a stream of them.
   */
  private calls = new Map<string, { last: number; key: string; at: number }>()
  private shownApp: string | null = null
  /** the offers a recording's stop closed, by app, so a call that turns out to go on can be offered again (#138) */
  private stopKeys = new Map<string, string[]>()
  /** apps whose call came back after its recording stopped as ended */
  private back = new Set<string>()

  private automatic: boolean
  // Only an explicit opt-in includes a call in progress. Launching with the
  // preference already on must not start recording an always-open mic.
  private includeCurrent = false
  // Independent of the prompt history: cleared() runs on every start and stop.
  private observedMic: Set<string> | undefined
  private handled = new Map<string, { last: number; event?: string; atLaunch?: boolean }>()
  private unboundStop: number | undefined
  private recordedEvents = new Map<string, number>()

  constructor(private d: WatchDeps) { this.automatic = !!d.automaticAtLaunch }

  setAutomatic(on: boolean) {
    if (on === this.automatic) return
    this.automatic = on
    this.includeCurrent = on
    this.generation++
    if (this.shown && this.shown !== 'stop') {
      this.d.hide()
      this.shown = null
    }
  }

  private updateDismissals(held: Set<string>, now: number) {
    for (const a of held) { const c = this.calls.get(a); if (c) c.last = now }
    for (const [a, c] of this.calls) if (now - c.last >= NEW_CALL_MS) this.calls.delete(a)
    // a call app whose call is over (off the mic long enough) is a new call next time
    for (const k of [...this.dismissed]) {
      const app = k.startsWith('app:') ? callAppName(k.slice(4)) : undefined
      if (app !== undefined && !held.has(app ?? '') && !this.calls.has(app ?? '')) this.dismissed.delete(k)
    }
  }

  /** Track recordings in both modes, even when Stop or Cancel happens between reads. */
  private markRecorded(app: string, now: number) {
    this.handled.set(app, { last: now, event: this.handled.get(app)?.event })
  }

  private trackCalls(s: Signals, now: number, held: Set<string>) {
    for (const [app, entry] of this.handled) {
      if (this.observedMic?.has(app) && held.has(app)) entry.last = now
      else if (now - entry.last >= NEW_CALL_MS) this.handled.delete(app)
    }
    // With detection disabled a manual recording may have no app. Treat a
    // call seen immediately after Stop as that call, until a release.
    const justStopped = this.unboundStop !== undefined && now - this.unboundStop < NEW_CALL_MS
    this.unboundStop = undefined
    for (const app of held) {
      if (s.recording || justStopped) this.markRecorded(app, now)
      // A brief mic dropout after launch is not a new call either.
      else if (this.automatic && !this.observedMic && !this.includeCurrent && !this.handled.has(app)) {
        this.handled.set(app, { last: now, atLaunch: true })
      }
    }
    this.observedMic = held
  }

  private automaticCall(s: Signals, now: number, held: Set<string>, previous?: Set<string>) {
    this.updateDismissals(held, now)
    for (const [key, end] of this.recordedEvents) if (now >= end) this.recordedEvents.delete(key)
    // Closing or timing out "Take notes?" dismissed an offer, not a recording.
    // The switch supersedes that offer once. Subsequent reads need a new call.
    const includeCurrent = this.includeCurrent
    this.includeCurrent = false
    const candidates = includeCurrent ? s.micApps : s.micApps.filter(m => {
      const app = callAppName(m.bundleId, s.runningApps)
      return app && previous && !previous.has(app)
    })
    const call = decide({ ...s, micApps: candidates }, now, includeCurrent ? new Set() : this.dismissed)
    if (!call?.app || this.recordedEvents.has(call.key)) return
    const last = this.handled.get(call.app)
    if (last && !(includeCurrent && last.atLaunch)) {
      if (previous?.has(call.app) || !last.event || !call.event || call.key === last.event) return
    }
    this.handled.set(call.app, { last: now, event: call.event ? call.key : undefined })
    if (call.event) this.recordedEvents.set(call.key, call.event.end)
    // Consume the attempt even if access or the model is missing, or the user
    // cancels before the next reading. Never retry while this call continues.
    if (this.d.ready && !this.d.ready()) return
    // A manual start/stop or a settings change during the permission check
    // invalidates this attempt, even if the recorder is free again by then.
    const generation = this.generation
    return this.d.recordCall?.(call, () => generation === this.generation)
  }

  /** recordings started with Join and record: plainly a call, so it may stop by itself once that call has ended (#100) */
  private joins = new Set<string>()
  joined(meetingId: string) { if (this.enabled) this.joins.add(meetingId) }

  setDetectionEnabled(on: boolean) {
    if (this.enabled === on) return
    this.enabled = on
    this.generation++
    if (on) return
    this.d.hide()
    this.cleared()
    this.shownApp = null
    this.idleCall = null
    this.wasRecording = false
    this.idleMic.clear()
    this.dismissed.clear()
    this.joins.clear()
  }

  /** the person closed the start card */
  dismiss(key: string) { this.dismissed.add(key); this.shown = null }
  /** "Keep going": ask again in a while, not every tick */
  keepGoing() { if (this.rec) this.rec.snoozeUntil = this.d.now() + SNOOZE; this.shown = null }
  /** Close: no more stop questions during this recording. */
  dismissStop() { if (this.rec) this.rec.snoozeUntil = Infinity; this.shown = null }
  /** the card went away by an action, or a recording started or stopped (a resumed note is watched afresh); a recording
   *  closes its call, even one too short for a look to see, so the next call gets its own offer */
  cleared() {
    if (this.automatic) this.generation++
    this.shown = null; this.rec = null; this.calls.clear()
  }

  /** Stop and Cancel can both happen before the next mic reading. */
  stopped(m: Meeting) {
    const app = m.app ?? this.idleCall?.app
    if (app) this.markRecorded(app, this.d.now())
    else if (!this.enabled || this.includeCurrent) this.unboundStop = this.d.now()
    this.cleared()
  }

  /** someone is on a call now: recording, or a call app on the mic (card closed or never clicked) */
  onCall(): boolean { return !!this.d.active() || this.idleMic.size > 0 }

  async tick(): Promise<void> {
    if (!this.enabled || this.busy) return
    const generation = this.generation
    this.busy = true
    try {
      const now = this.d.now()
      const runners = callRunners(this.d.active()?.app ?? null)
      const options = runners.length ? { owners: runners } : undefined
      const reading = await this.d.read(now, this.automatic ? { ...options, requireMic: true } : options)
      if (generation !== this.generation) return
      const rec = this.d.active()
      const s: Signals = { ...reading, recording: !!rec }
      const previous = this.observedMic
      const held = new Set(s.micApps.flatMap(m => callAppName(m.bundleId, s.runningApps) ?? []))
      this.trackCalls(s, now, held)
      if (!rec) this.idleMic = new Set(held)
      if (this.automatic) {
        const attempt = this.automaticCall(s, now, held, previous)
        if (attempt) {
          await attempt
          if (generation !== this.generation) return
        }
      }
      if (rec) this.recording(rec, s, now)
      else if (!this.automatic) this.idle(s, now, this.wasRecording)
      this.wasRecording = !!rec
    } finally {
      this.busy = false
      // The settings tick may have arrived while an old reading was in flight.
      if (generation !== this.generation && this.includeCurrent) await this.tick()
    }
  }

  private idle(s: Signals, now: number, justStopped = false) {
    this.rec = null
    // the recording just ended while its call app still holds the mic (Finish in Yogurt, then Zoom closes a few seconds
    // later): that call is done, as if its card were closed. It is forgiven once the app lets go of the mic, as below.
    // A recording ending closes its call: once the app lets go of the mic, the next call is new (back-to-back meetings)
    if (justStopped) this.calls.clear()
    if (justStopped) {
      this.stopKeys.clear()
      for (let p = decide(s, now, this.dismissed); p; p = decide(s, now, this.dismissed)) {
        this.dismissed.add(p.key)
        const app = p.app ?? p.key
        this.stopKeys.set(app, [...(this.stopKeys.get(app) ?? []), p.key])
      }
    }
    // the call window came back after a stop by it (a popup hid it, #138): that call goes on, so it is offered again
    for (const app of this.back) {
      for (const k of this.stopKeys.get(app) ?? []) this.dismissed.delete(k)
      this.stopKeys.delete(app); this.calls.delete(app)
    }
    this.back.clear()
    const call = decide(s, now, new Set())
    this.idleCall = call?.app ? { app: call.app, at: now } : null
    this.updateDismissals(this.idleMic, now)
    let p = this.d.ready && !this.d.ready() ? null : decide(s, now, this.dismissed)
    // this call was offered already: under another key (its event ended) or after a moment off the mic. A different
    // calendar meeting that starts after that offer is the next meeting, though: it gets its own.
    const before = p && this.calls.get(p.app ?? p.key)
    if (p && before && this.shown !== p.key && !(p.event && p.key !== before.key && p.event.start > before.at)) p = null
    if (!p) {
      // a card stays up through a blip; it goes when its call is over
      if (this.shown && !(this.shownApp && this.calls.has(this.shownApp))) { this.shown = null; this.shownApp = null; this.d.hide() }
      return
    }
    if (this.shown === p.key) return
    this.shown = p.key
    this.shownApp = p.app ?? p.key
    this.calls.set(p.app ?? p.key, { last: now, key: p.key, at: now })
    console.info(`CALL offer app=${p.app} mic=${s.micApps.filter(m => callAppName(m.bundleId, s.runningApps) === p.app).map(m => m.bundleId).join(',')}`)
    this.d.offer(p)
  }

  private recording(m: Meeting, s: Signals, now: number) {
    const starting = this.rec?.id !== m.id
    // started by hand (no call app yet: New note, the agenda): the mic alone never stops it, only asks (a pre-join
    // screen lets go of the mic); its call window going away does. Join and record
    // starts with no app too, but it is a call: like a card start it stops once its call app was on the mic and has gone
    const byHand = starting ? !m.app && !this.joins.has(m.id) : this.rec!.byHand
    const recent = starting && this.idleCall && now - this.idleCall.at <= 6000 ? this.idleCall.app : null
    const observed = decide({ ...s, recording: false }, now, new Set())?.app ?? null
    if (!m.app && (observed || recent)) {
      m = this.d.bindApp(m.id, (observed || recent)!) ?? m
      if (m.app) console.info(`CALL bind meeting=${m.id} app=${m.app} via=${observed ? 'mic' : 'recent-mic'}`)
    } else if (starting) console.info(`CALL watch meeting=${m.id} app=${m.app ?? 'none'}`)
    if (starting) {
      this.rec = { id: m.id, lastMic: now, snoozeUntil: 0, seen: !!m.app && this.idleMic.has(m.app), stopped: false, byHand }
      this.idleCall = null; this.idleMic.clear()
      if (this.shown !== 'stop') this.shown = null
    }
    const r = this.rec!
    if (r.stopped) return
    const onMic = !!m.app && s.micApps.some((a) => { const n = callAppName(a.bundleId, s.runningApps); return n && n === m.app })
    // how often and how long the app lets go of the mic in a call that goes on, for the log
    if (onMic && r.offMic && r.seen) console.info(`CALL mic-back meeting=${m.id} app=${m.app} off_ms=${now - r.lastMic}`)
    r.offMic = !!m.app && !onMic
    if (onMic) r.seen = true
    // Without a bound call app there is no mic-loss evidence to ask about.
    const using = !m.app || onMic
    if (using) r.lastMic = now
    const silentMs = this.d.silentMs?.() ?? 0
    // A call window with people seen, then gone: the call ended, whatever the mic says (Zoom can keep it). That is no
    // pre-join screen letting go of the mic, so it ends a recording started by hand too.
    const win = m.app ? this.d.callWindow?.(m.id) ?? null : null
    // a Meet tab behind another tab is out of the reader's sight while its call goes on and the browser keeps the mic: a
    // tab is gone only as long as the browser has been off the mic too, so a tab switch never stops or asks
    const goneMs = win?.tab ? Math.min(win.goneMs, now - r.lastMic) : win?.goneMs ?? 0
    const mic = s.micApps.filter((a) => callAppName(a.bundleId, s.runningApps) === m.app).map((a) => a.bundleId).join(',') || 'none'
    if (goneMs > 0 && (r.windowLogAt === undefined || now - r.windowLogAt >= 10_000)) {
      // what the mic did after the window went away, so the next call that does not end shows why
      r.windowLogAt = now
      console.info(`CALL window-gone meeting=${m.id} app=${m.app} window_ms=${goneMs} on_mic=${onMic} mic=${mic} silent_ms=${silentMs}`)
    } else if (goneMs === 0) r.windowLogAt = undefined
    // The window gone and the app off the mic at once, then one of them back while the recording goes on: that was no
    // hang-up. How long both lasted (as the looks saw it) says whether a shorter wait would have cut the call off.
    const bothMs = Math.min(goneMs, now - r.lastMic)
    if (!bothMs && r.bothMs) console.info(`CALL went-on meeting=${m.id} app=${m.app} both_ms=${r.bothMs} on_mic=${onMic} window_ms=${goneMs}`)
    r.bothMs = bothMs
    const byWindow = windowGone(goneMs)
    // a window that looks gone while the app holds the mic and people still talk is no hang-up (a stalled reader read it
    // gone mid-call, 12-03): that only asks. A call that ended goes quiet, and then the window ends it.
    // Zoom left: no window and no mic together (detect.ts HUNG_UP_MS). Never a browser tab, which another tab hides.
    const leftZoom = m.app === 'Zoom' && !win?.tab && r.seen && bothMs >= HUNG_UP_MS
    // FaceTime has no call window to watch: the app that ran the call (Phone on macOS 26, or FaceTime) quitting, with
    // the call's sound off the mic for the same short wait, is the hang-up (#380). One left open keeps the slower rule.
    const runners = callRunners(m.app)
    const appQuit = runners.length > 0 && r.seen && !runners.some((id) => s.runningApps?.includes(id)) && now - r.lastMic >= HUNG_UP_MS
    const hungUp = leftZoom || appQuit || (byWindow && !(onMic && silentMs < WINDOW_GONE_MS))
    const byMic = !r.byHand && callGone({ app: m.app, seen: r.seen, micIdleMs: now - r.lastMic, silentMs, graceMs: this.d.graceMs })
    if ((hungUp || byMic) && this.d.autoStop && this.d.autoStopOn?.()) {
      console.info(`CALL gone meeting=${m.id} app=${m.app} idle_ms=${now - r.lastMic} silent_ms=${silentMs} via=${appQuit ? 'app-quit' : leftZoom && !byWindow ? 'hung-up' : hungUp ? 'window' : 'mic'} window_ms=${goneMs} mic=${mic}`)
      r.stopped = true
      if (this.shown === 'stop') { this.shown = null; this.d.hide() }
      this.d.autoStop(m)
      // the app still on the mic, or the short wait: the window may only have looked gone, so watch a while for it to
      // show the call again
      if (hungUp && !appQuit && (onMic || !byWindow) && m.app) { const app = m.app; this.d.lookForCall?.(m, () => this.back.add(app)) }
      return
    }
    const over = byWindow || ended(now - r.lastMic, silentMs)
    if (over && this.shown !== 'stop' && now >= r.snoozeUntil) {
      console.info(`CALL stop-card meeting=${m.id} app=${m.app ?? 'none'} reason=${byWindow ? 'window-gone' : 'mic-idle-and-silent'} window_ms=${goneMs} idle_ms=${now - r.lastMic} silent_ms=${silentMs}`)
      this.shown = 'stop'; this.d.askStop(m)
    }
    else if (!over && this.shown === 'stop') { this.shown = null; this.d.hide() }
  }
}
