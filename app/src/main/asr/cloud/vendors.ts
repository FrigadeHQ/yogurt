import type { SpeechVendor } from '../../../shared/speechCloud'
import { assemblyai, ASSEMBLYAI_LANGUAGES } from './assemblyai'
import { deepgram, DEEPGRAM_MONO, DEEPGRAM_MULTI } from './deepgram'
import { elevenlabs } from './elevenlabs'
import { openai } from './openai'
import { soniox, SONIOX_LANGUAGES } from './soniox'
import type { CloudAdapter } from './types'

export const ADAPTERS: Record<SpeechVendor, CloudAdapter> = { assemblyai, deepgram, elevenlabs, openai, soniox }

/**
 * Whether the vendor documents the main language spoken (the first of CloudRequest.languages; none known: yes).
 * ElevenLabs lists "90+ languages, including" and OpenAI lists none: both are taken as broad, and the key test settles it.
 */
export function speaks(vendor: SpeechVendor, languages: string[]): boolean {
  const main = languages[0]
  if (!main) return true
  if (vendor === 'assemblyai') return ASSEMBLYAI_LANGUAGES.has(main)
  if (vendor === 'deepgram') return DEEPGRAM_MULTI.has(main) || DEEPGRAM_MONO.has(main)
  if (vendor === 'soniox') return SONIOX_LANGUAGES.has(main)
  return true
}
