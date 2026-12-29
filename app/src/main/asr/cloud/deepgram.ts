import { ask, heard, timed, type Refusal } from './http'
import type { CloudAdapter } from './types'

/** what Nova-3's language=multi and its hints cover (docs: nova-3-language-prompting); any other hint is a 400 */
export const DEEPGRAM_MULTI = new Set('af ar be bn bs bg ca zh hr cs da nl en et fi fr gl de el gu he hi hu id it ja kn ko lv lt mk ms mr no fa pl pt ro ru sr sk sl es sv tl ta te th tr uk vi xh zu'.split(' '))
/** Nova-3 one language at a time (docs: models-languages-overview) */
export const DEEPGRAM_MONO = new Set(('ab ady af ak sq am ar hy as az eu be bn brx bs bg ca ckb zh hr cs da dv nl mhr en et fi fr gl ka de el gu ha he hi hu is id it ja kbd kab kln kn ks kk rw kok ko ky lv lt lg luo mk ms ml mr mn ne kmr no or ps fa '
  + 'pl pt pa ro ru sat sr sd si sk sl nr es sw sv tl dav ta te th tn tr uk ur ug uz ve vi cy fy yo zu').split(' '))

// a language it does not have is refused on every piece, not this one alone
const refusal: Refusal = (status, body) => status === 400 && body?.err_code === 'INVALID_QUERY_PARAMETER' ? 'unavailable' : undefined

export const deepgram: CloudAdapter = async (r) => {
  const main = r.languages[0]
  const multi = !main || (r.languages.length > 1 && DEEPGRAM_MULTI.has(main))
  // mip_opt_out: the audio is not kept to train their models
  const query = new URLSearchParams({ model: 'nova-3', language: multi ? 'multi' : main, smart_format: 'true', mip_opt_out: 'true' })
  if (multi) for (const l of r.languages) if (DEEPGRAM_MULTI.has(l)) query.append('language_hint', l)
  const body = await ask('Deepgram', r, `https://api.deepgram.com/v1/listen?${query}`, { method: 'POST', headers: { Authorization: `Token ${r.key}`, 'Content-Type': 'audio/wav' }, body: new Uint8Array(r.wav) }, refusal)
  const channel = body.results?.channels?.[0], best = channel?.alternatives?.[0]
  const words = timed(best?.words?.map((w: any) => ({ text: w.punctuated_word ?? w.word, start: w.start, end: w.end })), 1000)
  const language = heard(best?.languages?.[0] ?? channel?.detected_language)
  return { text: String(best?.transcript ?? '').trim(), ...(words && { words }), ...(language && { language }) }
}
