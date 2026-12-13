import { EventEmitter } from 'node:events'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createQuitCleanups } from '../src/main/quitCleanups'

describe('cleanups at quit', () => {
  afterEach(() => vi.restoreAllMocks())
  it('runs every cleanup in the order added, from one will-quit listener however many there are', () => {
    const app = new EventEmitter(), onQuit = createQuitCleanups(app), ran: number[] = []
    for (let i = 0; i < 20; i++) onQuit(() => ran.push(i))
    expect(app.listenerCount('will-quit')).toBe(1)
    expect(ran).toEqual([])
    app.emit('will-quit')
    expect(ran).toEqual(Array.from({ length: 20 }, (_, i) => i))
  })
  it('a cleanup that throws is logged and the ones after it still run', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const app = new EventEmitter(), onQuit = createQuitCleanups(app), after = vi.fn(), failure = new Error('helper already gone')
    onQuit(() => { throw failure })
    onQuit(after)
    expect(() => app.emit('will-quit')).not.toThrow()
    expect(after).toHaveBeenCalledOnce()
    expect(error).toHaveBeenCalledWith('cleanup at quit failed', failure)
  })
})
