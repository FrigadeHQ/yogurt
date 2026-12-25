import { ask, timed, wavBlob, type Refusal } from './http'
import type { CloudAdapter } from './types'

/** all the sync endpoint takes (docs: sync-stt/language-selection); any other code is a 400 */
export const ASSEMBLYAI_LANGUAGES = new Set('en es de fr it pt tr nl sv no da fi hi vi he ur ko ca gl ru ro et fa yue af mr zu xh nn ar ja zh en_au en_uk'.split(' '))

const refusal: Refusal = (status, body) => {
  // no credit has no status of its own here, only the message
  if (/balance is negative|top up|insufficient (balance|credit|funds)/i.test(`${body?.title} ${body?.detail} ${body?.error}`)) return 'credit'
  // 400 covers both a bad recording and a request it won't take at all
  if (status === 400 && !/audio/i.test(`${body?.title} ${body?.detail}`)) return 'unavailable'
  return undefined
}

export const assemblyai: CloudAdapter = async (r) => {
  const form = new FormData()
  // without the main language, steering by the others would pull the words into them
  const codes = ASSEMBLYAI_LANGUAGES.has(r.languages[0]) ? r.languages.filter((l) => ASSEMBLYAI_LANGUAGES.has(l)) : []
  form.append('config', new Blob([JSON.stringify({ ...(codes.length && { language_codes: codes }), timestamps: true })], { type: 'application/json' }))
  form.append('audio', wavBlob(r.wav), 'audio.wav')
  const body = await ask('AssemblyAI', r, 'https://sync.assemblyai.com/v1/transcribe', { method: 'POST', headers: { Authorization: r.key, 'X-AAI-Model': 'universal-3-6-pro' }, body: form }, refusal)
  const words = timed(body.words, 1)
  return { text: String(body.text ?? '').trim(), ...(words && { words }) }
}
