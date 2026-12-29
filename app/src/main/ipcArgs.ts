import { REWRITE_NOTE_MAX } from '../shared/rewriteNote'
import { NOTES_AI_KINDS, type NotesAi } from '../shared/notesAi'
import { isSpeechVendor, type SpeechCloudChoice } from '../shared/speechCloud'
import type { Template, TemplateId } from '../shared/summaryTemplates'

/**
 * What the windows send is checked before it is used: a page should never be able to make main throw, or reach a
 * file outside a meeting's folder, by sending something odd.
 */

/** a meeting id (a UUID): letters, digits and dashes only, so it is always safe in a path */
export const isId = (x: unknown): x is string => typeof x === 'string' && /^[\w-]{1,64}$/.test(x)

/** text from a page, at most `max` characters; anything that isn't text is undefined */
export const text = (x: unknown, max: number): string | undefined => (typeof x === 'string' ? x.slice(0, max) : undefined)

/** Missing or blank means the usual rewrite; malformed values must not start one. */
export const rewriteNote = (x: unknown): string | undefined => x === undefined ? '' : text(x, REWRITE_NOTE_MAX)?.trim()
/** Missing keeps the summary's own template; null for anything that is not one, which must not start a rewrite. */
export const templatePick = (x: unknown, templates: readonly Template[]): TemplateId | null | undefined => x === undefined ? undefined : templates.find((y) => y.id === x)?.id ?? null

/** Settings → Models → AI model: which one, and a server's address, model and key as typed */
export function notesAiInput(x: unknown): (NotesAi & { key?: string }) | undefined {
  if (!x || typeof x !== 'object') return undefined
  const o = x as Record<string, unknown>
  const kind = NOTES_AI_KINDS.find((k) => k === o.kind)
  if (!kind) return undefined
  const url = text(o.url, 2000), model = text(o.model, 300), key = text(o.key, 4000)
  return { kind, ...(url ? { url } : {}), ...(model ? { model } : {}), ...(key ? { key } : {}) }
}

/** Settings → Models → Transcription: no vendor is this computer; a vendor nobody knows is refused, not read as that */
export function speechCloudInput(x: unknown): SpeechCloudChoice | undefined {
  if (!x || typeof x !== 'object') return undefined
  const o = x as Record<string, unknown>
  if (o.vendor === undefined) return {}
  if (!isSpeechVendor(o.vendor)) return undefined
  const key = text(o.key, 4000)
  return { vendor: o.vendor, ...(key ? { key } : {}) }
}
