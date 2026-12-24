import type { SummaryTemplate } from '../../shared/summaryTemplates'

/**
 * How the summaries other than the general one are written (enhance.ts has that one). Like every prompt, these are
 * never translated; the model writes the headings in the summary's language.
 */

/** the section a template lists what will be done under; a standup has none, its "Next" says it */
export const stepsHeading = (template: SummaryTemplate = 'general'): string | undefined =>
  template === 'standup' ? undefined : template === 'one-on-one' ? 'Commitments' : 'Next steps'

/** The rules and shape that take the place of the general ones. mine: they typed notes of their own. */
export function templateRules(template: Exclude<SummaryTemplate, 'general'>, o: { mine: boolean; noYou: boolean }): string[] {
  return [
    '- Markdown only. Start right away with the first "## " heading: no title, no introduction, nothing after the last bullet.',
    ...(template === 'one-on-one' ? oneOnOne(o.noYou) : standup),
    '- Leave out any heading the transcript has nothing for. Never write an empty one, and never write "None", "Nothing" or "Not discussed" under one.',
    '- Leave out small talk, personal chat and talk about the call itself.',
    '- Copy numbers, amounts, dates and durations exactly as said. A figure given as a guess ("about", "roughly", "I think") stays a guess.',
    '- Abbreviations and acronyms stay as said (like "QBR"); never turn one into a person.',
    '- Cover the whole meeting, the end as well.',
    ...(o.mine ? ['- Their typed notes show what they care about, and facts they typed go in where they belong. Never copy their lines or labels, and a question or step they planned goes in only if the transcript shows it was asked or done.'] : []),
    '- Use only what was said or typed. Never make anything up, and never guess at what someone feels, wants or is stuck on.',
    '',
    'The shape, with made-up placeholders:',
    ...(template === 'one-on-one' ? [
      '## Their topics', '- <point>', '  - <detail>', '## Feedback', '- <point>', '## Growth', '- <point>', '## Commitments', '- **<Name>:** <task>, by <when>',
    ] : [
      '## <Name>', '- **Done**', '  - <what they finished>', '- **Next**', '  - <what they will do>', '- **Blocked**', '  - <what is in their way>',
    ]),
  ]
}

const oneOnOne = (noYou: boolean) => [
  '- This was a 1:1 between two people. Use only these "## " headings, in this order:',
  '  - "## Their topics": what the other person brought up, with what was said and decided about each. Something the person these notes are for brought up goes here too when it fits nowhere else, saying who raised it.',
  '  - "## Feedback": feedback one of them gave the other, praise or criticism, saying who gave it to whom. An opinion about the work or about someone else is not feedback.',
  '  - "## Growth": the other person\'s career, skills, role or goals, only if they talked about it.',
  `  - "## Commitments", last: what someone said they would do after the meeting, one bullet each, as "- **Name:** what they will do, by when" (when only if it was said)${noYou ? '' : ', "**You:**" for the person these notes are for'}. Only here does a bullet start with a bold name.`,
  '- Say each thing once, under the heading it fits best. A bullet is one full point of up to about 20 words with its concrete details; more detail goes in "  - " bullets under it.',
]

const standup = [
  '- This was a standup. Write one "## " section per person who gave an update, named with only their name, in the order they spoke. Never a section for someone invited who gave no update.',
  '- In each, up to three bullets, "- **Done**", "- **Next**" and "- **Blocked**", with what they said as "  - " bullets under each: short, one thing each, keeping names, numbers and dates.',
  '- "Done" is what they finished or worked on, "Next" what they said they will do, "Blocked" only what they said is in their way. A task that is merely unfinished is not blocked.',
  '- Put something under a person only when the transcript makes clear it is theirs. What was decided for everyone, or can\'t be told whose it is, goes last as plain "- " bullets under "## Team".',
]

/** a whole bullet that says there was nothing to say; one with a fact in it ("Nothing ships until Friday") is kept */
const NOTHING = /^(?:none|n\/a|nothing|no (?:known |new |current |specific )?(?:blockers?|updates?|topics?|feedback|growth|commitments?|next steps)|not (?:mentioned|discussed|stated|specified|applicable))(?: (?:was|were|to|at|this|the|in|during|for|now|yet|today|time|report|share|add|mentioned|discussed|reported|given|stated|shared|raised|specified|noted|made|meeting|transcript))*$/i
const BULLET = /^\s*[-*+]\s+/
/** also a placeholder of the shape, copied as it is */
const saysNothing = (line: string) => {
  const text = line.replace(BULLET, '').trim()
  return /^<[^>]*>$/.test(text) || NOTHING.test(text.replace(/[*_()[\]]/g, '').replace(/^(?:done|next|blocked)\s*:\s*/i, '').replace(/[.!\s]+$/, '').trim())
}

/** A small model fills in the headings it has nothing for: those, and the bullets saying so, are taken out. */
export function withoutEmpty(md: string, template: SummaryTemplate): string {
  const level = (l: string) => /^(#{1,6})\s/.exec(l)?.[1].length
  /** a standup's "- **Done**", which only names what is under it */
  const label = (l: string) => template === 'standup' && /^[-*+]\s+\*\*[^*]+\*\*:?\s*$/.test(l)
  const out: string[] = []
  // from the end, so a heading left with only empty labels is empty as well
  for (const l of md.split('\n').filter((x) => x.trim() && (level(x) || !saysNothing(x))).reverse()) {
    const under = out.at(-1), at = level(l)
    const ends = under === undefined || (level(under) ?? Infinity) <= (at ?? 6)
    if (at ? ends : label(l) && (ends || label(under))) continue
    out.push(l)
  }
  return out.reverse().join('\n')
}
