type Quits = { on(event: 'will-quit', listener: () => void): unknown }

/**
 * What Yogurt stops when it quits (helpers, timers, shortcuts) runs from one will-quit listener. With a listener
 * each there were more than Node's ten per event, so every start put "MaxListenersExceededWarning: Possible
 * EventEmitter memory leak detected" in main.log as an error. A cleanup that throws doesn't keep the ones after it
 * from running, as a throwing listener did.
 */
export function createQuitCleanups(app: Quits) {
  const cleanups: (() => void)[] = []
  app.on('will-quit', () => {
    for (const cleanup of cleanups) {
      try { cleanup() } catch (e) { console.error('cleanup at quit failed', e) }
    }
  })
  return (cleanup: () => void) => { cleanups.push(cleanup) }
}
