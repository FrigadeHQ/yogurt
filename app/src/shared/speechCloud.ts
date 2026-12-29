/**
 * Who turns speech into text: this computer (the default), or a cloud service the person picked in Settings → Models
 * with their own key. A vendor gets each finished piece of audio; this computer reads it whenever the vendor can't.
 */
export const SPEECH_VENDORS = ['assemblyai', 'deepgram', 'elevenlabs', 'openai', 'soniox'] as const
export type SpeechVendor = typeof SPEECH_VENDORS[number]
/** product names are never translated */
export const SPEECH_VENDOR_NAMES: Record<SpeechVendor, string> = { assemblyai: 'AssemblyAI', deepgram: 'Deepgram', elevenlabs: 'ElevenLabs', openai: 'OpenAI', soniox: 'Soniox' }
export const isSpeechVendor = (v: unknown): v is SpeechVendor => (SPEECH_VENDORS as readonly unknown[]).includes(v)

export type SpeechCloudState = {
  /** undefined: this computer */
  vendor?: SpeechVendor
  /** the vendors with a saved key (the key itself never leaves main) */
  keys: SpeechVendor[]
  /** also used when a saved recording is transcribed (Transcribe again, uploaded files) */
  recordings: boolean
  /** what went wrong with the chosen one, in plain words */
  problem?: string
}
/** vendor undefined: this computer. key: typed now; left out, the saved one is used */
export type SpeechCloudChoice = { vendor?: SpeechVendor; key?: string }
export type SpeechCloudResult = { ok: true } | { ok: false; error: string }
