import { createHash, randomBytes } from 'node:crypto'

const BASE62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'

/** A share id: 22 base62 characters (about 131 bits), unbiased (bytes ≥ 248 are thrown away) */
export function newId(): string {
  let out = ''
  while (out.length < 22) for (const b of randomBytes(32)) if (b < 248 && out.length < 22) out += BASE62[b % 62]
  return out
}

/** The owner token: 32 random bytes, given to the sharer once; the server keeps only its hash */
export const newOwnerToken = (): string => randomBytes(32).toString('base64url')
export const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex')
