/**
 * A microphone that delivers nothing at all (#169): peak under -80 dBFS for 30 s. A live mic always has a noise floor,
 * so quiet stretches (a person listening) are not dead, while a disconnected or switched-off headset reads as zeros.
 */
export const SILENT_PEAK = 1e-4
export const SILENT_MS = 30_000
/** a gap this long between frames means the stream paused or restarted: the 30 s starts over */
const GAP_MS = 1000

/**
 * Fed the mic's pcm frames on meeting time; says what changed: 'silent' once 30 s passed with no signal, 'back' when
 * signal returns. Muted or paused streams are not fed (reset instead), so silence while nobody expects audio says nothing.
 */
export function createMicSignal() {
  let since: number | undefined
  let last: number | undefined
  let silent = false
  return {
    frame(samples: Float32Array, ms: number): 'silent' | 'back' | undefined {
      if (last !== undefined && ms - last > GAP_MS) since = undefined
      last = ms
      let peak = 0
      for (const x of samples) { const a = Math.abs(x); if (a > peak) { peak = a; if (peak >= SILENT_PEAK) break } }
      if (peak >= SILENT_PEAK) {
        since = undefined
        if (!silent) return undefined
        silent = false
        return 'back'
      }
      since ??= ms
      if (!silent && ms - since >= SILENT_MS) { silent = true; return 'silent' }
      return undefined
    },
    /** the mic is muted or the recording paused: starts over; true when a silent hint was up and must clear */
    reset(): boolean {
      const was = silent
      since = undefined; last = undefined; silent = false
      return was
    },
  }
}
