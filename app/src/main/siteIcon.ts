import { resolve4 } from 'node:dns/promises'
import { get as httpsGet } from 'node:https'
import { BlockList, isIPv4 } from 'node:net'
import { directoryDomain } from './directory'
import { MAX_ICON_BYTES } from '../shared/directory'

export function safeDomain(domain: string) {
  try {
    return directoryDomain(domain) === domain && !/\.(?:local|internal|lan|home|localhost|onion|arpa|invalid|test)$/.test(domain)
  } catch { return false }
}

// Pin a public IPv4 address for the entire request. Never resolve the hostname again on connect.
const blocked = new BlockList()
for (const range of ['0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16',
  '172.16.0.0/12', '192.0.0.0/24', '192.0.2.0/24', '192.88.99.0/24', '192.168.0.0/16', '198.18.0.0/15',
  '198.51.100.0/24', '203.0.113.0/24', '224.0.0.0/4', '240.0.0.0/4']) {
  const [address, bits] = range.split('/')
  blocked.addSubnet(address, Number(bits))
}
export const publicAddress = (address: string) => isIPv4(address) && !blocked.check(address)

// Exclude vector images and large rasters before entering the isolated decoder.
const fits = (width: number, height: number) => width > 0 && height > 0 && width <= 1024 && height <= 1024
export function iconType(b: Buffer) {
  if (b.length < 22 || b.length > MAX_ICON_BYTES) return null
  if (b.toString('hex', 0, 8) === '89504e470d0a1a0a' && b.length >= 33 && b.toString('latin1', 12, 16) === 'IHDR'
    && fits(b.readUInt32BE(16), b.readUInt32BE(20))) return 'image/png'
  if (b.readUInt32LE(0) === 65536) {
    const n = b.readUInt16LE(4)
    if (!n || n > 64 || 6 + n * 16 > b.length) return null
    for (let i = 6; i < 6 + n * 16; i += 16) {
      const offset = b.readUInt32LE(i + 12), size = b.readUInt32LE(i + 8)
      if (offset < 6 + n * 16 || size < 16 || offset + size > b.length) return null
      if (b.readUInt32BE(offset) === 0x89504e47) {
        if (size < 33 || !fits(b.readUInt32BE(offset + 16), b.readUInt32BE(offset + 20))) return null
      } else if (!fits(b.readUInt32LE(offset + 4), b.readUInt32LE(offset + 8))) return null
    }
    return 'image/x-icon'
  }
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP' && b.length >= 30) {
    const kind = b.toString('latin1', 12, 16)
    if (kind === 'VP8X' && fits(1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3))) return 'image/webp'
    if (kind === 'VP8L' && fits(1 + (b.readUInt16LE(21) & 16383), 1 + ((b.readUInt32LE(21) >>> 14) & 16383))) return 'image/webp'
    if (kind === 'VP8 ' && fits(b.readUInt16LE(26) & 16383, b.readUInt16LE(28) & 16383)) return 'image/webp'
  }
  if (b.readUInt16BE(0) === 0xffd8) {
    for (let i = 2; i + 9 <= b.length && b[i] === 255;) {
      const marker = b[i + 1], size = b.readUInt16BE(i + 2)
      if (size < 2 || i + 2 + size > b.length || marker === 0xda) return null
      if ([0xc0, 0xc1, 0xc2].includes(marker)) return fits(b.readUInt16BE(i + 5), b.readUInt16BE(i + 7)) ? 'image/jpeg' : null
      i += 2 + size
    }
  }
  return null
}

// A fresh HTTPS connection has no browser cookies, referrer, proxy credentials or redirect handling.
function requestIcon(domain: string, address: string, path: string, signal: AbortSignal): Promise<Buffer | null> {
  return new Promise((resolve, reject) => {
    const req = httpsGet({ hostname: address, servername: domain, headers: { Host: domain }, path, signal, agent: false }, res => {
      res.on('error', reject)
      if (res.statusCode !== 200 || Number(res.headers['content-length']) > MAX_ICON_BYTES) {
        resolve(null); res.destroy(); return
      }
      const parts: Buffer[] = []
      let size = 0
      res.on('data', (chunk: Buffer) => {
        size += chunk.length
        if (size > MAX_ICON_BYTES) { resolve(null); res.destroy(); return }
        parts.push(chunk)
      })
      res.on('end', () => resolve(Buffer.concat(parts)))
    })
    req.on('error', reject)
  })
}

export async function siteIcon(domain: string, signal: AbortSignal, io = { resolve: resolve4 as (name: string) => Promise<string[]>, get: requestIcon }) {
  if (signal.aborted || !safeDomain(domain)) return null
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(6000)])
  const addresses = await io.resolve(domain)
  const address = addresses.find(publicAddress)
  if (!address) return null
  for (const path of ['/favicon.ico', '/apple-touch-icon.png']) {
    if (deadline.aborted) return null
    const bytes = await io.get(domain, address, path, deadline)
    if (bytes && iconType(bytes)) return bytes
  }
  return null
}
