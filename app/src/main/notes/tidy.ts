const STRUCTURE = /^\s*(#{1,6}\s|[-*+]\s|\d+[.)]\s)/
const LEAD_IN = /^\s*(?:(?:sure|certainly|of course)[!.,:]?\s*)?(?:here(?: is| are|['’]s)\b.*\b(?:notes|summary|version)\b.*|(?:sure|certainly|of course)[!.:]?)\s*$/i
const BLOCK_LEAD = /^(?:(?:sure|certainly|of course)[!.,:]?\s*)?(?:here(?: is| are|['’]s)\b.*|(?:revised|updated) )(?:section|block|bullet|heading|paragraph|summary|notes)\b.*:$/i
const CLOSING = /^\s*(?:let me know if you (?:need|want|would like)\b|let me know if you['’]d like\b|(?:i )?hope (?:this helps|these notes help)\b|feel free to ask\b)/i

const unfenced = (md: string) => md.replace(/\r\n?/g, '\n').split('\n').filter(l => !/^\s*```/.test(l))

function prose(lines: string[], revision = false): string {
  while (lines.length && (!lines[0].trim() || LEAD_IN.test(lines[0]) || revision && BLOCK_LEAD.test(lines[0].trim()))) lines.shift()
  while (lines.length && (!lines.at(-1)!.trim() || CLOSING.test(lines.at(-1)!))) lines.pop()
  return lines.join('\n').trim()
}

/** Revisions need the blank lines to tell paragraphs apart. Discard echoed labels and outer wrappers. */
export function tidyRevision(raw: string): string {
  return prose(unfenced(raw), true)
    .replace(/^<(summary|section|block|notes|current|markdown)\b[^>]*>([\s\S]*)<\/\1>$/i, '$2')
    .replace(/^Block \d+:[ \t]*\n?/gim, '').trim()
}

/** Blank lines in freshly written notes would appear as empty paragraphs in the editor. */
export function tidyNotes(md: string, keepProse = false): string {
  const lines = unfenced(md).filter(l => l.trim())
  if (keepProse) return prose(lines)
  const first = lines.findIndex((l) => STRUCTURE.test(l))
  if (first === -1) return lines.join('\n').trim()
  let last = lines.length - 1
  while (last > first && !STRUCTURE.test(lines[last]) && !/^\s{2,}\S/.test(lines[last])) last--
  return lines.slice(first, last + 1).join('\n').trim()
}
