import { ask, heard, wavBlob, type Refusal } from './http'
import type { CloudAdapter } from './types'

// 429 is both "slow down" and "out of money"
const SPENT = /credit_balance_exhausted|insufficient_quota|spend_limit_exceeded|usage_limit_exceeded|billing_hard_limit/
const refusal: Refusal = (status, body) => {
  const { code, type, param, message } = body?.error ?? {}
  if (SPENT.test(`${code} ${type}`)) return 'credit'
  if (code === 'invalid_api_key') return 'key'
  if (status !== 400) return undefined
  // only the recording's own fault is 'audio'; a language or model it won't take fails every piece
  const audio = param ? param === 'file' : /audio|corrupt|decod/i.test(`${code} ${message}`)
  return audio ? undefined : 'unavailable'
}

export const openai: CloudAdapter = async (r) => {
  const form = new FormData()
  form.append('model', 'gpt-transcribe')
  form.append('file', wavBlob(r.wav), 'audio.wav')
  for (const l of r.languages) form.append('languages[]', l)
  const body = await ask('OpenAI', r, 'https://api.openai.com/v1/audio/transcriptions', { method: 'POST', headers: { Authorization: `Bearer ${r.key}` }, body: form }, refusal)
  const language = heard(body.languages?.[0]?.code)
  return { text: String(body.text ?? '').trim(), ...(language && { language }) }
}
