import { ask, heard, timed, wavBlob, type Refusal } from './http'
import type { CloudAdapter } from './types'

const BAD_AUDIO = /^(invalid_audio|invalid_audio_format|audio_too_long|audio_too_short|invalid_file_type)$/

const refusal: Refusal = (status, body) => {
  // a used-up quota can answer 401, like a bad key; older answers name it in `status`
  const said = [body?.detail?.code, body?.detail?.status]
  if (said.includes('quota_exceeded') || said.includes('insufficient_credits')) return 'credit'
  if (said.includes('invalid_api_key')) return 'key'
  // any other 400 is about the request (a language, the model), which every piece would repeat
  if (status === 400 && body?.detail?.param !== 'file' && !said.some((s) => BAD_AUDIO.test(s))) return 'unavailable'
  return undefined
}

export const elevenlabs: CloudAdapter = async (r) => {
  const form = new FormData()
  form.append('model_id', 'scribe_v3')
  form.append('file', wavBlob(r.wav), 'audio.wav')
  form.append('timestamps_granularity', 'word')
  form.append('tag_audio_events', 'false')
  form.append('diarize', 'false')
  const [main, ...others] = r.languages
  if (main) form.append('language_code', main)
  for (const l of others) form.append('secondary_language_codes', l)
  const body = await ask('ElevenLabs', r, 'https://api.elevenlabs.io/v1/speech-to-text', { method: 'POST', headers: { 'xi-api-key': r.key }, body: form }, refusal)
  // the list also holds the spaces between words
  const words = timed(body.words?.filter((w: any) => w.type === 'word'), 1000)
  const language = heard(body.language_code)
  return { text: String(body.text ?? '').trim(), ...(words && { words }), ...(language && { language }) }
}
