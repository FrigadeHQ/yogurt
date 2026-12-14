/** How long a meeting stays in the Trash before it is deleted for good */
export const TRASH_DAYS = 30
const DAY = 24 * 60 * 60 * 1000

/** meetings moved to the Trash before this time are due to go */
export const trashCutoff = (now: number) => now - TRASH_DAYS * DAY

/** Whole days remaining; rounding down never offers more time than the purge allows. */
export const trashDaysLeft = (trashedAt: number, now = Date.now()) =>
  Math.max(0, Math.floor((trashedAt - trashCutoff(now)) / DAY))

/** The next countdown change, using the purge's elapsed days rather than calendar midnights. */
export function nextTrashChange(trashedAt: number, now = Date.now()): number | undefined {
  const remaining = trashedAt - trashCutoff(now)
  return remaining >= DAY ? now + remaining % DAY + 1 : undefined
}
