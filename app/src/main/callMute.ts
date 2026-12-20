import { micIsOff, micPendingAction, type MicState } from '../shared/types'

/**
 * Yogurt's mic follows the person's own mute in the call app. Only a change in the call moves it, so muting or unmuting
 * by hand in Yogurt stays until the person next presses mute in the call. The first reading can turn the mic off but
 * never on: someone who muted Yogurt before the call was read is not unmuted by it.
 */
export function createCallMute(d: {
  on: () => boolean
  micState: (id: string) => MicState | undefined
  paused: (id: string) => boolean
  set: (id: string, muted: boolean) => boolean
}) {
  /** the call's mute last followed, per meeting */
  const followed = new Map<string, boolean>()
  return {
    /** the call app was read, and says whether the person is muted in it */
    seen(id: string, muted: boolean) {
      if (!d.on()) { followed.delete(id); return }
      const last = followed.get(id)
      if (last === muted) return
      if (last === undefined && !muted) { followed.set(id, muted); return }
      const state = d.micState(id)
      // the mic can't change right now: the next reading tries again
      if (!state || state === 'unconfirmed' || micPendingAction(state) || d.paused(id)) return
      if (micIsOff(state) === muted || d.set(id, muted)) followed.set(id, muted)
    },
    ended(id: string) { followed.delete(id) },
  }
}
