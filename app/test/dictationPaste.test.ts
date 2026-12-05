import { afterEach, expect, it, vi } from 'vitest'
import { execFile } from 'node:child_process'
import { pressPaste } from '../src/main/dictation/paste'

vi.mock('node:child_process', () => ({ execFile: vi.fn() }))
vi.mock('../src/main/calendar', () => ({ helperPath: vi.fn(() => '/fixture/yogurt-mac') }))
afterEach(() => { vi.clearAllMocks(); delete process.env.YOGURT_FAKE })

/** the helper ends with this exit code (0 is success) */
const exits = (code: number) => vi.mocked(execFile).mockImplementation(((_f: string, _a: string[], _o: object, cb: (e: unknown) => void) => {
  cb(code === 0 ? null : Object.assign(new Error('exit'), { code }))
}) as never)

it.each(['darwin', 'win32'])('presses paste through the helper on %s', async platform => {
  exits(0)
  expect(await pressPaste(platform)).toBe('pasted')
  expect(execFile).toHaveBeenCalledWith('/fixture/yogurt-mac', ['paste'], { timeout: 2000, windowsHide: true }, expect.any(Function))
})
it('exit code 2 means Accessibility is off', async () => {
  exits(2)
  expect(await pressPaste('darwin')).toBe('no-permission')
})
it.each([1, 127])('any other failure is failed (exit %s)', async code => {
  exits(code)
  expect(await pressPaste('darwin')).toBe('failed')
})
it('a timeout or missing helper is failed', async () => {
  vi.mocked(execFile).mockImplementation(((_f: string, _a: string[], _o: object, cb: (e: unknown) => void) => {
    cb(Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' }))
  }) as never)
  expect(await pressPaste('win32')).toBe('failed')
})
it('Linux is not supported and runs nothing', async () => {
  expect(await pressPaste('linux')).toBe('failed')
  expect(execFile).not.toHaveBeenCalled()
})
it('fake mode pastes without running anything', async () => {
  process.env.YOGURT_FAKE = '1'
  expect(await pressPaste('darwin')).toBe('pasted')
  expect(execFile).not.toHaveBeenCalled()
})
