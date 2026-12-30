import { msg } from './i18n'

/**
 * Things still being worked on, which a person can try from Settings → Beta. Each is one switch, off unless turned
 * on, kept in settings.json under its key. A new one is a line here (and the code that asks betaOn for its key).
 */
export type BetaFeature = { key: string; title: string; description: string }
/** TinyASR reads meetings instead of the bigger speech models (main/asr/tinyasr.ts) */
export const LIGHTWEIGHT = 'lightweightTranscription'
/** with none, Settings → Beta is hidden (shared/routes.ts) */
export const BETA_FEATURES: readonly BetaFeature[] = [
  { key: LIGHTWEIGHT, title: msg('Lightweight transcription'), description: msg('Transcribe with TinyASR, a much smaller model that needs less space and memory but may make more mistakes. Restart Yogurt to finish switching.') },
]

export type BetaKey = string
export type VoiceModelState = { phase: 'off' | 'ready' | 'failed' } | { phase: 'waiting'; bytes?: number } | { phase: 'downloading'; fraction: number }
export const isBetaKey = (key: unknown): key is BetaKey => BETA_FEATURES.some((f) => f.key === key)

/** A beta feature is on only when the person turned it on: never by default, also for settings saved before it existed */
export const betaOn = (settings: Partial<Record<BetaKey, unknown>>, key: BetaKey): boolean => settings[key] === true
