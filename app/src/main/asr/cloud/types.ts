/** What every cloud speech vendor's adapter is given and gives back. One finished piece of audio in, its words out. */
export type CloudRequest = {
  /** 16 kHz mono 16-bit wav, at most about 15 seconds */
  wav: Buffer
  key: string
  /**
   * ISO 639-1 codes of what is spoken, the main one first: ['en'], or ['hi', 'en'] (people who speak a language
   * other than English mix English into it). Empty: the vendor works it out.
   */
  languages: string[]
  signal: AbortSignal
  /** the proxy-aware fetch; adapters never call the global one */
  fetchFn: typeof fetch
}
/** times are milliseconds from the start of the wav */
export type CloudWord = { text: string; startMs: number; endMs: number }
export type CloudReading = {
  /** '' when nothing was said */
  text: string
  /** left out when the vendor gives no times */
  words?: CloudWord[]
  /** the ISO 639-1 code heard, when the vendor says */
  language?: string
}

/**
 * key: the key was refused. credit: no credit or quota left. rate: too many requests. unavailable: network, timeout or
 * the vendor's own fault. audio: this piece of audio was refused; the next may be fine.
 */
export type CloudFailure = 'key' | 'credit' | 'rate' | 'unavailable' | 'audio'
export class CloudError extends Error {
  constructor(readonly kind: CloudFailure, message: string, readonly retryAfterMs?: number) { super(message) }
}

export type CloudAdapter = (r: CloudRequest) => Promise<CloudReading>
