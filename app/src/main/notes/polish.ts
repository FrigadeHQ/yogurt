import { noteNumbers, UNHEARD } from './verify'

/**
 * The local model's last pass over notes stitched from parts (stitch.ts): topics that are the same under different
 * names become one and the order gets better. It may only rearrange, so its answer is kept only when every number,
 * next-step owner and decision is still there; anything else and the stitched notes stand.
 */
export const polishPrompt = (notes: string, language: string): string => [
  'These notes on one meeting were written part by part and joined, so one topic may appear under two names and the order is by time.',
  '<notes>', notes, '</notes>', '',
  `Tidy them, in ${language || 'the language they are in'}: merge sections about the same topic, put the most important first, and remove points said twice.`,
  'Keep every number, price, date, name, "Decided:" line and next step exactly as written. Add nothing that is not there. Same shape: "## " sections with "- " bullets, "## Next steps" last. Markdown only.',
].join('\n')

const owners = (md: string) => [...md.matchAll(/^\s*[-*]\s+\*\*([^*\n]+?):\*\*/gm)].map((m) => m[1].trim().toLowerCase())
const marks = (md: string) => md.split(UNHEARD).length - 1
const bare = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
/** every "Decided:" line and every next step, each of which has to come through word for word */
function promises(md: string): string[] {
  let steps = false
  return md.split('\n').flatMap((line) => {
    if (/^#/.test(line)) { steps = /^#+\s*next steps?\b/i.test(line); return [] }
    return line.trim() && (steps || /\bDecided:/.test(line)) ? [bare(line)] : []
  })
}
const same = (a: string[], b: string[]) => { const x = new Set(a), y = new Set(b); return x.size === y.size && [...x].every((v) => y.has(v)) }

export function keepsEverything(before: string, after: string): boolean {
  return /^## /m.test(after)
    && after.length >= before.length * 0.6 && after.length <= before.length * 1.15
    && same(noteNumbers(before), noteNumbers(after))
    && same(owners(before), owners(after))
    && marks(after) === marks(before)
    && same(promises(before), promises(after))
}
