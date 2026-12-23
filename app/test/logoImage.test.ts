import { afterEach, expect, it, vi } from 'vitest'
import { logoImage } from '../src/main/logoImage'

const bytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
const uri = 'data:image/png;base64,' + bytes.toString('base64')
const { load, draw, close } = vi.hoisted(() => ({ load: vi.fn(), draw: vi.fn(), close: vi.fn() }))
vi.mock('electron', () => ({ WebContentsView: class {
  webContents = { loadURL: load, executeJavaScript: draw, isDestroyed: () => false, close, on: vi.fn(), setWindowOpenHandler: vi.fn() }
} }))

afterEach(() => { vi.useRealTimers(); vi.clearAllMocks() })
it.each(['load', 'draw'])('releases the shared decoder after a stuck %s so subsequent uploads still work', async stage => {
  vi.useFakeTimers()
  draw.mockResolvedValue(uri)
  let resolve!: (value: string) => void
  const stuck = new Promise<string>(done => { resolve = done })
  const hang = stage === 'load' ? load : draw
  hang.mockReturnValueOnce(stuck)
  const results: (string | null)[] = []
  void logoImage(bytes).then(result => results.push(result))
  void logoImage(bytes).then(result => results.push(result))
  await vi.advanceTimersByTimeAsync(15000)
  expect(results).toEqual([null, uri])
  expect(close).toHaveBeenCalledTimes(2)
  resolve(uri)
  await vi.advanceTimersByTimeAsync(0)
  expect(results).toEqual([null, uri])
})
