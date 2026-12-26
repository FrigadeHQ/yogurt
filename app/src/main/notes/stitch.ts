/**
 * Notes for a long meeting on a small model (Apple Intelligence reads about 4,000 tokens at once): each part's notes
 * are joined as they are, in order, instead of being summarised again. Summarising notes on notes in rounds dropped
 * most of the later topics; joining drops nothing, and costs no model call.
 */

/** a heading the model gives the actions of a part (the prompt asks for "Next steps") */
const STEPS = /^(?:next steps?|action items?|actions|follow[- ]?ups?|to[- ]?dos?)\b/i

const key = (heading: string) => heading.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
const clean = (heading: string) => heading.replace(/^#{1,6}\s+/, '').replace(/\*\*/g, '').replace(/[:\s]+$/, '').trim()

/**
 * The parts' notes ("### topic" and "- " bullets each) as one set of notes: a "## " section per topic, in the order
 * topics first came up, a topic that comes back in a later part continuing its section, and every part's next steps
 * together in a last "## Next steps".
 */
export function stitchNotes(parts: string[]): string {
  const sections = new Map<string, { heading: string; lines: string[] }>()
  const steps: string[] = []
  const seen = new Set<string>()
  for (const part of parts) {
    let into: string[] | undefined
    let at = ''
    for (const raw of part.split('\n')) {
      const line = raw.replace(/\s+$/, '')
      if (!line.trim()) continue
      const h = /^#{1,6}\s+(.+)$/.exec(line.trim())
      if (h) {
        const heading = clean(h[1])
        if (STEPS.test(heading)) { into = steps; at = 'steps'; continue }
        const k = key(heading)
        if (!k) { into = undefined; at = ''; continue }
        let s = sections.get(k)
        if (!s) { s = { heading, lines: [] }; sections.set(k, s) }
        into = s.lines; at = k
        continue
      }
      // a line before any heading belongs to no topic: kept under a general one rather than lost
      if (!into) {
        let s = sections.get('notes')
        if (!s) { s = { heading: 'Notes', lines: [] }; sections.set('notes', s) }
        into = s.lines; at = 'notes'
      }
      // the same point twice (a part repeating the one before it) is kept once
      const id = `${at}|${line.trim().toLowerCase()}`
      if (seen.has(id)) continue
      seen.add(id)
      into.push(line)
    }
  }
  const out: string[] = []
  for (const { heading, lines } of sections.values()) {
    if (!lines.length) continue
    out.push(`## ${heading}`, ...lines)
  }
  if (steps.length) out.push('## Next steps', ...steps)
  return out.join('\n')
}

/** the "## " headings with up to a few bullets each, cut at a line to at most chars: enough for a title */
export function outline(md: string, chars = 1500): string {
  const lines: string[] = []
  let under = 0, total = 0
  for (const line of md.split('\n')) {
    if (line.startsWith('## ')) under = 0
    else if (++under > 2) continue
    if (total + line.length + 1 > chars) break
    lines.push(line)
    total += line.length + 1
  }
  return lines.join('\n')
}
