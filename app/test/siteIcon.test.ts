import { EventEmitter } from 'node:events'
import { Readable } from 'node:stream'
import { afterEach, expect, it, vi } from 'vitest'
import { MAX_ICON_BYTES } from '../src/shared/directory'
import { iconType, siteIcon } from '../src/main/siteIcon'

const get = vi.hoisted(() => vi.fn())
vi.mock('node:https', () => ({ get }))
vi.mock('node:dns/promises', () => ({ resolve4: async () => ['93.184.216.34'] }))
afterEach(() => get.mockReset())
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
const response = (statusCode: number, chunks: Buffer[], headers = {}) => (_: unknown, receive: Function) => {
  receive(Object.assign(Readable.from(chunks), { headers, statusCode }))
  return new EventEmitter()
}

it('never sends cookies, follows redirects or uses a different host on fallback', async () => {
  get.mockImplementationOnce(response(302, [png], { location: 'https://elsewhere.example/path', 'set-cookie': 'test=1' }))
    .mockImplementationOnce(response(200, [png]))
  expect(await siteIcon('cedar.example', new AbortController().signal)).toEqual(png)
  expect(get.mock.calls.map(([args]) => args.path)).toEqual(['/favicon.ico', '/apple-touch-icon.png'])
  for (const [args] of get.mock.calls) {
    expect(args.headers).toEqual({ Host: 'cedar.example' })
    expect(args).toMatchObject({ agent: false, hostname: '93.184.216.34', servername: 'cedar.example' })
  }
})

it('caps both declared and chunked bodies, even with no Content-Length', async () => {
  get.mockImplementationOnce(response(200, [png], { 'content-length': MAX_ICON_BYTES + 1 }))
    .mockImplementationOnce(response(200, [png, Buffer.alloc(MAX_ICON_BYTES)]))
  expect(await siteIcon('cedar.example', new AbortController().signal)).toBeNull()
})

it('allows bounded raster formats, including the PNG frames in a site icon', () => {
  const ico = Buffer.alloc(22)
  ico.writeUInt16LE(1, 2); ico.writeUInt16LE(1, 4); ico.writeUInt32LE(png.length, 14); ico.writeUInt32LE(22, 18)
  expect(iconType(Buffer.concat([ico, png]))).toBe('image/x-icon')
  expect(iconType(ico)).toBeNull()
  const webp = Buffer.from('UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA', 'base64')
  expect(iconType(webp)).toBe('image/webp')
  const jpg = Buffer.from('ffd8ffe000040000ffc0001108000a000a03012200021101031101ffd9', 'hex')
  expect(iconType(jpg)).toBe('image/jpeg')
  jpg.writeUInt16BE(65535, 13)
  expect(iconType(jpg)).toBeNull()
})
