import { afterEach, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
const calls = vi.hoisted(() => ({ exec: vi.fn(), spawn: vi.fn() }))
vi.mock('node:child_process', () => ({ execFile: calls.exec, spawn: calls.spawn }))
import { linuxIconTheme } from '../src/main/linuxIconTheme'
afterEach(() => vi.clearAllMocks())
function watch() {
  const process = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), kill: vi.fn() })
  calls.spawn.mockReturnValue(process)
  const changed = vi.fn(), stop = linuxIconTheme(changed)
  const reply = (text: string, error: Error | null = null) => calls.exec.mock.lastCall![3](error, text)
  return { process, changed, stop, reply }
}
it('reads system dark mode and rereads split portal notifications independently of app appearance', () => {
  const w = watch()
  w.reply('variant uint32 1'); expect(w.changed).toHaveBeenLastCalledWith(true)
  w.process.stdout.emit('data', 'string "org.freedesktop.appearance"\n')
  w.process.stdout.emit('data', 'string "color-scheme"\nvariant uint32 2')
  expect(calls.exec).toHaveBeenCalledTimes(2)
  w.reply('variant uint32 2'); expect(w.changed).toHaveBeenLastCalledWith(false)
  w.stop(); expect(w.process.kill).toHaveBeenCalledOnce()
})
it('coalesces signals during a read and ignores callbacks after shutdown', () => {
  const w = watch()
  for (let i = 0; i < 3; i++) w.process.stdout.emit('data', 'org.freedesktop.appearance color-scheme')
  expect(calls.exec).toHaveBeenCalledOnce()
  w.reply('variant uint32 0'); expect(calls.exec).toHaveBeenCalledTimes(2)
  expect(w.changed).toHaveBeenLastCalledWith(false)
  w.stop(); w.reply('variant uint32 1')
  expect(w.changed).toHaveBeenCalledOnce()
})
it('retains the native fallback when the portal is absent or replies with unsupported data', () => {
  const w = watch()
  w.process.emit('error', Error('not installed'))
  w.reply('', Error('no portal'))
  expect(w.changed).not.toHaveBeenCalled()
  w.process.stdout.emit('data', 'org.freedesktop.appearance color-scheme')
  w.reply('variant string "dark"'); expect(w.changed).not.toHaveBeenCalled()
  w.stop()
})
