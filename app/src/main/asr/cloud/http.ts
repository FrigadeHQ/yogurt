import { CloudError, type CloudFailure, type CloudRequest, type CloudWord } from './types'

/** what a refusal's JSON body says, when the status alone does not settle it; undefined: go by the status */
export type Refusal = (status: number, body: any) => CloudFailure | undefined

const byStatus = (status: number): CloudFailure => status === 401 || status === 403 ? 'key' : status === 402 ? 'credit' : status === 429 ? 'rate'
  : status === 400 || status === 413 || status === 415 || status === 422 ? 'audio' : 'unavailable'

/** seconds or an HTTP date */
function retryAfter(value: string | null): number | undefined {
  if (!value) return
  const ms = /^\d+(\.\d+)?$/.test(value.trim()) ? Number(value) * 1000 : Date.parse(value) - Date.now()
  return Number.isFinite(ms) ? Math.max(0, ms) : undefined
}

/** A request that failed without an answer. The caller giving up is passed on as it is; a deadline is the vendor's failing. */
export function lost(vendor: string, signal: AbortSignal, error: unknown): unknown {
  if (signal.aborted && signal.reason?.name !== 'TimeoutError') return error
  // the message is ours: fetch's own can quote a header, and with it the key
  return new CloudError('unavailable', signal.aborted ? `${vendor} took too long` : `${vendor} could not be reached`)
}

/** One request to a vendor: its JSON answer, or a CloudError saying why not */
export async function ask(vendor: string, r: Pick<CloudRequest, 'key' | 'signal' | 'fetchFn'>, url: string, init: RequestInit, refusal?: Refusal): Promise<any> {
  // a pasted line break or curly quote makes a header fetch refuses, which would read as a network fault
  if (!/^[\x21-\x7e]+$/.test(r.key)) throw new CloudError('key', `The ${vendor} key has characters a key cannot have`)
  let res: Response, text: string
  try {
    // a redirect would carry the key to wherever it points
    res = await r.fetchFn(url, { ...init, redirect: 'error', signal: r.signal })
    text = await res.text()
  } catch (error) { throw lost(vendor, r.signal, error) }
  let body: any
  try { body = JSON.parse(text) } catch { body = undefined }
  if (!res.ok) throw new CloudError(refusal?.(res.status, body) ?? byStatus(res.status), `${vendor} answered ${res.status}`, retryAfter(res.headers.get('retry-after')))
  // a delete answers with nothing
  if (init.method !== 'DELETE' && (!body || typeof body !== 'object')) throw new CloudError('unavailable', `${vendor} sent an answer that could not be read`)
  return body
}

export const wavBlob = (wav: Buffer): Blob => new Blob([new Uint8Array(wav)], { type: 'audio/wav' })

/** all or nothing: a word without its times would otherwise drop out of lines built from the words */
export function timed(words: Array<{ text?: unknown; start?: unknown; end?: unknown }> | undefined, msPerUnit: number): CloudWord[] | undefined {
  if (!words?.length || !words.every((w) => typeof w.text === 'string' && typeof w.start === 'number' && typeof w.end === 'number')) return
  return words.map((w) => ({ text: (w.text as string).trim(), startMs: Math.round((w.start as number) * msPerUnit), endMs: Math.round((w.end as number) * msPerUnit) }))
}

/** "en-US" or "eng" as "en"; undefined for what has no two-letter code */
export function heard(code: unknown): string | undefined {
  if (typeof code !== 'string') return
  try {
    const l = new Intl.Locale(code.replace('_', '-')).language
    return l.length === 2 ? l : undefined
  } catch { return }
}
