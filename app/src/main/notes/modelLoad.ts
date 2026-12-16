import { CANCEL_MODEL } from '../../shared/engine-protocol'

function wait<T>(done: Promise<T>, signal?: AbortSignal, leave?: () => void): Promise<T> {
  if (!signal) return done
  return new Promise<T>((resolve, reject) => {
    const cancel = () => { leave?.(); reject(new Error('Stopped')) }
    signal.addEventListener('abort', cancel, { once: true })
    done.then(resolve, reject).finally(() => signal.removeEventListener('abort', cancel))
    if (signal.aborted) cancel()
  })
}

/** One model fits in a worker. Share a matching load and wait to switch models until it settles. */
export class ModelLoad<T> {
  private active?: { key: string; done: Promise<T>; stop: AbortController; callers: number }

  get pending() { return this.active?.done }
  clear() { this.active = undefined }

  async run(key: string, signal: AbortSignal | undefined, start: (signal: AbortSignal) => Promise<T>): Promise<T> {
    signal?.throwIfAborted()
    while (this.active && (this.active.key !== key || this.active.stop.signal.aborted)) {
      await wait(this.active.done.catch(() => {}), signal)
      signal?.throwIfAborted()
    }
    if (!this.active) {
      const stop = new AbortController()
      const done = start(stop.signal).finally(() => {
        if (this.active?.done === done) this.clear()
      })
      this.active = { key, done, stop, callers: 0 }
    }
    const load = this.active
    load.callers++
    // Only the last caller to leave can stop the worker, and only when the work is cancelled: a job paused for other
    // work leaves the load running for the next one, which joins it. A later job gets a fresh signal.
    return wait(load.done, signal, () => { if (--load.callers === 0 && signal?.reason === CANCEL_MODEL) load.stop.abort(signal.reason) })
  }
}
