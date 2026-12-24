import { describe, expect, it, vi } from 'vitest'
import { notesKeyReader } from '../src/main/notesAi/key'

const sealed = 'k:' + Buffer.from('fixture').toString('base64')
const unused = () => { throw new Error('unexpected legacy read') }

describe('saved server credentials while writing notes', () => {
  it('uses asynchronous Keychain access on macOS and leaves the main event loop free', async () => {
    let grant!: (reply: { result: string }) => void
    const waiting = new Promise<{ result: string }>(resolve => { grant = resolve })
    const decryptStringAsync = vi.fn(() => waiting)
    const open = notesKeyReader('darwin', { decryptStringAsync }, unused)
    const result = open(sealed)
    await new Promise<void>(resolve => setImmediate(resolve))
    expect(decryptStringAsync).toHaveBeenCalledExactlyOnceWith(Buffer.from('fixture'))
    grant({ result: 'example' })
    expect(await result).toBe('example')
  })

  it('releases a cancelled job immediately and ignores a later answer from the OS', async () => {
    let grant!: (reply: { result: string }) => void
    const waiting = new Promise<{ result: string }>(resolve => { grant = resolve })
    const ctrl = new AbortController()
    const open = notesKeyReader('darwin', { decryptStringAsync: () => waiting }, unused)
    const attempt = open(sealed, ctrl.signal)
    ctrl.abort()
    await expect(attempt).rejects.toBe(ctrl.signal.reason)
    grant({ result: 'late' })
  })

  it('does not ask for a key on a job already cancelled', async () => {
    const decryptStringAsync = vi.fn(async () => ({ result: 'example' }))
    const open = notesKeyReader('darwin', { decryptStringAsync }, unused)
    await expect(open(sealed, AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' })
    expect(decryptStringAsync).not.toHaveBeenCalled()
  })

  it('reports a refusal without leaking details or trying a different reader', async () => {
    const legacy = vi.fn(() => 'unexpected')
    const open = notesKeyReader('darwin', { decryptStringAsync: async () => { throw new Error('private details') } }, legacy)
    await expect(open(sealed)).rejects.toMatchObject({ message: "Yogurt couldn't open secure storage.", unreachable: false })
    expect(legacy).not.toHaveBeenCalled()
  })

  it('keeps the existing reader for other platforms and earlier formats', async () => {
    const decryptStringAsync = vi.fn(async () => ({ result: 'unexpected' }))
    const legacy = vi.fn(() => 'original')
    for (const os of ['win32', 'linux'] as const) {
      expect(await notesKeyReader(os, { decryptStringAsync }, legacy)(sealed)).toBe('original')
    }
    expect(await notesKeyReader('darwin', { decryptStringAsync }, legacy)('b:Zml4dHVyZQ==')).toBe('original')
    expect(legacy).toHaveBeenCalledTimes(3)
    expect(decryptStringAsync).not.toHaveBeenCalled()
  })
})
