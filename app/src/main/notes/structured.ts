/**
 * Notes a model wrote in a fixed shape (Apple Intelligence's guided generation: topics with points and decisions, and
 * next steps with who, what and by when), written out as the Markdown every other model writes. A model that wrote
 * Markdown anyway (the local model standing in) is passed through.
 */

type Topic = { title?: unknown; points?: unknown; decisions?: unknown }
type Step = { owner?: unknown; task?: unknown; due?: unknown }

const one = (v: unknown): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '')
const bullet = (v: unknown): string => one(v).replace(/^[-*•]\s+/, '')
const list = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : [])
/** said when there is nothing: left out rather than written as a point */
const NOTHING = /^(?:none|n\/?a|nothing(?: (?:was )?decided)?|no decisions?(?: (?:were )?(?:made|reached))?|not (?:said|specified|mentioned)|unspecified|unknown|tbd|-)\.?$/i
const said = (v: unknown): string => { const s = bullet(v); return NOTHING.test(s) ? '' : s }

/**
 * level: the heading topics go under ("##" for whole notes, "###" for a part's). Returns the Markdown, or undefined
 * when the answer isn't in this shape.
 */
export function structuredNotes(raw: string, level: '##' | '###'): string | undefined {
  let data: { topics?: unknown; nextSteps?: unknown }
  try { data = JSON.parse(raw) } catch { return }
  if (!data || typeof data !== 'object' || !Array.isArray(data.topics)) return
  const out: string[] = []
  /** what the topics say, to tell a next step that only repeats it */
  const pointsSaid = new Set<string>()
  const bare = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
  for (const topic of list<Topic>(data.topics)) {
    const points = list(topic?.points).map(said).filter(Boolean)
    const decisions = list(topic?.decisions).map(said).filter(Boolean).map((d) => `Decided: ${d.replace(/^decided\s*:\s*/i, '')}`)
    if (!points.length && !decisions.length) continue
    for (const p of points) pointsSaid.add(bare(p))
    out.push(`${level} ${one(topic?.title).replace(/^#+\s*/, '') || 'Notes'}`, ...[...points, ...decisions].map((p) => `- ${p}`))
  }
  const steps = list<Step>(data.nextSteps).flatMap((s) => {
    const task = said(s?.task)
    // the model sometimes writes a point again as someone's next step
    if (!task || pointsSaid.has(bare(task))) return []
    const owner = said(s?.owner).replace(/\*|:+$/g, '').trim(), due = said(s?.due).replace(/^by\s+/i, '')
    const when = due && !task.toLowerCase().includes(due.toLowerCase()) ? `, by ${due}` : ''
    return [`- ${owner ? `**${owner}:** ` : ''}${task.replace(/[.]$/, '')}${when}`]
  })
  if (steps.length) out.push(`${level} Next steps`, ...steps)
  return out.join('\n')
}
