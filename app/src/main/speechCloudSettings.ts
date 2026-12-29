import { language, t } from '../shared/i18n'
import { spokenLanguageName, type Spoken } from '../shared/spoken'
import { isSpeechVendor, SPEECH_VENDORS, SPEECH_VENDOR_NAMES, type SpeechCloudChoice, type SpeechCloudResult, type SpeechCloudState, type SpeechVendor } from '../shared/speechCloud'
import { CloudError, type CloudAdapter, type CloudFailure } from './asr/cloud/types'
import { ADAPTERS, speaks } from './asr/cloud/vendors'
import { clipStart } from './asr/speedCheck'
import { wavBytes } from './asr/transcribe'
import { loadSettings, updateSettings } from './settings'

const TEST_MS = 30_000

/** ISO 639-1 codes for what is spoken, as CloudRequest.languages wants them: whisper's Javanese differs, and Hawaiian has no two-letter code */
export function cloudLanguages(spoken: Spoken): string[] {
  if (spoken === 'multi' || spoken === 'haw') return []
  if (spoken === 'en') return ['en']
  return [spoken === 'jw' ? 'jv' : spoken, 'en']
}

/** test mode's vendors: nothing leaves this computer; the key "bad" is refused */
const stand: CloudAdapter = async ({ key }) => {
  if (key === 'bad') throw new CloudError('key', 'refused (fake)')
  return { text: '' }
}
export const FAKE_ADAPTERS = Object.fromEntries(SPEECH_VENDORS.map((v) => [v, stand])) as Record<SpeechVendor, CloudAdapter>

/** why the key wasn't saved */
const refused = (kind: CloudFailure, name: string) => ({
  key: () => t('{name} didn’t accept this key. Check it and try again.', { name }),
  credit: () => t('Your {name} account has no credit left. Add credit there and try again.', { name }),
  rate: () => t('{name} is getting too many requests. Try again in a moment.', { name }),
  unavailable: () => t('Yogurt couldn’t reach {name}. Check your internet connection and try again.', { name }),
  audio: () => t('{name} couldn’t read the test audio. Try again.', { name }),
})[kind]()

/** what went wrong while it was in use: this computer has taken over */
const trouble = (kind: CloudFailure, name: string) => ({
  key: () => t('{name} didn’t accept your key, so this computer is transcribing.', { name }),
  credit: () => t('Your {name} account has no credit left, so this computer is transcribing.', { name }),
  rate: () => t('{name} is getting too many requests, so this computer is transcribing some of the audio.', { name }),
  unavailable: () => t('Yogurt couldn’t reach {name}, so this computer is transcribing.', { name }),
  audio: () => t('{name} couldn’t read some of the audio, so this computer transcribed it.', { name }),
})[kind]()

/** a piece of the bundled clip (English, whatever is spoken: only the refusal counts); a build without it sends a second of quiet noise */
const testWav = () => wavBytes(clipStart() ?? Float32Array.from({ length: 16000 }, () => (Math.random() - 0.5) * 0.002))

/**
 * Settings → Models → Transcription: this computer (the default), or a cloud service with the person's own key. A key is
 * saved only once the service has read a short clip with it, sealed, and never handed to a window. Picking this computer
 * keeps the keys for later.
 */
export function createSpeechCloudSettings(d: {
  /** settings.json */
  file: string
  seal: (plain: string) => string
  open: (sealed: string) => string
  fetchFn: typeof fetch
  adapters?: Record<SpeechVendor, CloudAdapter>
  testMs?: number
  /** what is spoken, as CloudRequest.languages: the key is tested the way it will be used */
  languages?: () => string[]
}) {
  // the last failure, kept in memory only: the next start tries again anyway
  let failed: { vendor: SpeechVendor; kind: CloudFailure } | undefined
  // a later choice wins over a test still running for an earlier one
  let choices = 0
  const load = () => loadSettings(d.file)
  const vendor = () => { const v = load().speechVendor; return isSpeechVendor(v) ? v : undefined }
  const keyOf = (v: SpeechVendor): string | undefined => {
    const sealed = load().speechKeys?.[v]
    if (typeof sealed !== 'string') return undefined
    // a keychain that changed can't open it any more: the key is typed again
    try { return d.open(sealed) || undefined } catch { return undefined }
  }

  return {
    state(): SpeechCloudState {
      const s = load(), v = vendor()
      // a saved key that can't be opened shows as refused
      const kind = v && (failed?.vendor === v ? failed.kind : !keyOf(v) ? 'key' as const : undefined)
      return {
        ...(v ? { vendor: v } : {}),
        keys: SPEECH_VENDORS.filter((x) => typeof s.speechKeys?.[x] === 'string'),
        recordings: s.speechRecordings === true,
        ...(v && kind ? { problem: trouble(kind, SPEECH_VENDOR_NAMES[v]) } : {}),
      }
    },
    async use(choice: SpeechCloudChoice): Promise<SpeechCloudResult> {
      const mine = ++choices
      const v = choice.vendor
      if (!v) { failed = undefined; updateSettings(d.file, { speechVendor: undefined }); return { ok: true } }
      const name = SPEECH_VENDOR_NAMES[v]
      const key = choice.key?.trim() || keyOf(v)
      if (!key) return { ok: false, error: t('Paste your {name} API key first.', { name }) }
      const languages = d.languages?.() ?? ['en']
      if (!speaks(v, languages)) {
        return { ok: false, error: t('{name} can’t transcribe {language}. Choose another service, or keep transcription on this computer.', { name, language: spokenLanguageName(languages[0], language()) }) }
      }
      try {
        await (d.adapters ?? ADAPTERS)[v]({ wav: testWav(), key, languages, fetchFn: d.fetchFn, signal: AbortSignal.timeout(d.testMs ?? TEST_MS) })
      } catch (err) {
        return { ok: false, error: refused(err instanceof CloudError ? err.kind : 'unavailable', name) }
      }
      if (mine !== choices) return { ok: true }
      try { updateSettings(d.file, { speechVendor: v, speechKeys: { ...load().speechKeys, [v]: d.seal(key) } }) }
      catch { return { ok: false, error: t('Yogurt couldn’t save this key.') } }
      failed = undefined
      return { ok: true }
    },
    setRecordings(on: boolean): void { updateSettings(d.file, { speechRecordings: on || undefined }) },
    removeKey(v: SpeechVendor): void {
      choices++
      const keys = { ...load().speechKeys }
      delete keys[v]
      if (failed?.vendor === v) failed = undefined
      updateSettings(d.file, { speechKeys: Object.keys(keys).length ? keys : undefined, ...(vendor() === v ? { speechVendor: undefined } : {}) })
    },
    current(): { vendor: SpeechVendor; key: string } | undefined {
      const v = vendor(), key = v && keyOf(v)
      return v && key ? { vendor: v, key } : undefined
    },
    recordings: (): boolean => load().speechRecordings === true,
    problem(v: SpeechVendor, kind: CloudFailure): void { failed = { vendor: v, kind } },
    answered(v: SpeechVendor): void { if (failed?.vendor === v) failed = undefined },
  }
}
