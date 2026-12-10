import { spawn } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { expect, it, vi } from 'vitest'
import { muteOtherAudio } from '../src/main/dictation/mute'

vi.mock('node:child_process', () => ({ spawn: vi.fn() }))
vi.mock('../src/main/capture', () => ({ audioHelperPath: () => 'fixture-audio' }))

it("logs the helper's muting line and its problems, and stops it", async () => {
  const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), kill: vi.fn() })
  vi.mocked(spawn).mockReturnValueOnce(child as unknown as ReturnType<typeof spawn>)
  const info = vi.spyOn(console, 'info').mockImplementation(() => {}), warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const stop = muteOtherAudio()
  expect(spawn).toHaveBeenCalledWith('fixture-audio', ['mute-others'], { stdio: ['pipe', 'pipe', 'pipe'] })
  child.stdout.write('muting\n')
  child.stderr.write('mute-others: aggregate device failed: -1\n')
  await new Promise(r => setImmediate(r))
  expect(info).toHaveBeenCalledWith('DICTATION muting')
  expect(warn).toHaveBeenCalledWith('DICTATION mute-others: aggregate device failed: -1')
  stop()
  expect(child.kill).toHaveBeenCalledOnce()
})
