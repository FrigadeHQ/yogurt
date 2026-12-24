import { builtInTemplate, listsSteps, sectionAbout, sectionTitle, type SectionKey, type Template, type TemplateSection } from '../../shared/summaryTemplates'

/**
 * How the summaries other than the general one are written (enhance.ts has that one). Like every prompt, these are
 * never translated; the model writes the headings in the summary's language.
 */

/** the section a template lists what will be done under, when it ends with one; a standup has none, its "Next" says it */
export const stepsHeading = (template?: Template): string | undefined => {
  if (!template) return 'Next steps'
  const last = template.sections.at(-1)
  return template.layout !== 'people' && listsSteps(last) ? sectionTitle(last!) : undefined
}

/** general as it came: its summary is asked for in enhance.ts's own words, unchanged */
export const isPlainGeneral = (template?: Template): boolean =>
  !template || (template.layout === 'topics' && JSON.stringify(template.sections) === JSON.stringify(builtInTemplate('general')!.sections))

/** What a built-in section asks for, where that takes more than the line shown in Settings. One the person described is asked for in their words. */
const ASKS: Partial<Record<SectionKey, string>> = {
  theirTopics: 'what the other person brought up, with what was said and decided about each. Something the person these notes are for brought up goes here too when it fits nowhere else, saying who raised it.',
  feedback: 'feedback one of them gave the other, praise or criticism, saying who gave it to whom. An opinion about the work or about someone else is not feedback.',
  growth: 'the other person\'s career, skills, role or goals, only if they talked about it.',
  done: 'what they finished or worked on.',
  next: 'what they said they will do.',
  blocked: 'only what they said is in their way. A task that is merely unfinished is not blocked.',
  needs: 'what they said they want to solve or get done, and why it matters to them.',
  objections: 'doubts or concerns they raised, each with the answer it got, if any.',
  budget: 'prices, budget, contract terms and dates that were mentioned, saying who named them.',
  buying: 'who decides and who else is involved, the steps on their side, and other options they said they are considering.',
  experience: 'past work, projects and skills the candidate described, with the concrete examples they gave.',
  answers: 'the main questions the candidate was asked, each with what they answered. Report the answer; never rate the candidate or say how well they did, unless someone said so.',
  motivation: 'why they said they want the role or are leaving another, and what they said they are looking for.',
  theirQuestions: 'what the candidate asked, and what they were told.',
  progress: 'what works for the customer, how they use it, and results they mentioned.',
  issues: 'problems the customer reported, each with where it stands.',
  requests: 'what the customer asked for or wished existed, and why.',
  background: 'who the participant is, their role, and how they do this work today.',
  painPoints: 'what they said is hard, slow or annoying, with the example they gave and how they get around it.',
  reactions: 'what they said about an idea, design or product they were shown or told about, good and bad.',
  quotes: 'up to five telling sentences the participant said, copied word for word from the transcript in quotation marks. Never reword, shorten or join them.',
  goals: 'what the project should achieve, and how they will know.',
  scope: 'what is in, and what was left out or put off.',
  timeline: 'milestones and dates, as said.',
  risks: 'risks, dependencies and questions left open.',
  decisions: 'only what someone clearly decided or agreed to, and why.',
  wentWell: 'what people said went well.',
  wentBadly: 'problems people named, with the causes they gave. Never blame a person for one unless they said it was theirs.',
  ideas: 'changes people suggested for next time, saying which were agreed.',
}

const described = (s: TemplateSection) => (s.about === undefined && s.key ? ASKS[s.key] : undefined) ?? sectionAbout(s)
/** one line per section, saying what goes in it */
function sectionRules(sections: TemplateSection[], noYou: boolean): string[] {
  const steps = `what someone said they would do after the meeting, one bullet each, as "- **Name:** what they will do, by when" (when only if it was said)${noYou ? '' : ', "**You:**" for the person these notes are for'}. Only here does a bullet start with a bold name.`
  return sections.map((s, i) => {
    const what = listsSteps(s) ? steps : described(s)
    return `  - "## ${sectionTitle(s)}"${listsSteps(s) && i === sections.length - 1 ? ', last' : ''}${what ? `: ${what}` : ''}`
  })
}
const sectionShape = (sections: TemplateSection[]) => sections.flatMap((s, i) => [`## ${sectionTitle(s)}`, listsSteps(s) ? '- **<Name>:** <task>, by <when>' : '- <point>', ...(i || listsSteps(s) ? [] : ['  - <detail>'])])

/** What a general template that was changed ends with, in place of its "Next steps" */
export const afterTopics = (template: Template, noYou: boolean): { rules: string[]; shape: string[] } => template.sections.length ? {
  rules: ['- After the topics, these "## " sections, in this order, each only if the transcript has something for it. What goes in one of them is not repeated under a topic:', ...sectionRules(template.sections, noYou)],
  shape: sectionShape(template.sections).filter((l) => l !== '  - <detail>'),
} : { rules: [], shape: [] }

/** The rules and shape that take the place of the general ones. mine: they typed notes of their own. */
export function templateRules(template: Template, o: { mine: boolean; noYou: boolean }): string[] {
  const people = template.layout === 'people'
  return [
    '- Markdown only. Start right away with the first "## " heading: no title, no introduction, nothing after the last bullet.',
    ...(people ? perPerson(template) : [
      `- ${template.id === 'one-on-one' ? 'This was a 1:1 between two people. ' : ''}Use only these "## " headings, in this order:`,
      ...sectionRules(template.sections, o.noYou),
      '- Say each thing once, under the heading it fits best. A bullet is one full point of up to about 20 words with its concrete details; more detail goes in "  - " bullets under it.',
    ]),
    '- Leave out any heading the transcript has nothing for. Never write an empty one, and never write "None", "Nothing" or "Not discussed" under one.',
    '- Leave out small talk, personal chat and talk about the call itself.',
    '- Copy numbers, amounts, dates and durations exactly as said. A figure given as a guess ("about", "roughly", "I think") stays a guess.',
    '- Abbreviations and acronyms stay as said (like "QBR"); never turn one into a person.',
    '- Cover the whole meeting, the end as well.',
    ...(o.mine ? ['- Their typed notes show what they care about, and facts they typed go in where they belong. Never copy their lines or labels, and a question or step they planned goes in only if the transcript shows it was asked or done.'] : []),
    '- Use only what was said or typed. Never make anything up, and never guess at what someone feels, wants or is stuck on.',
    '',
    'The shape, with made-up placeholders:',
    ...(people ? ['## <Name>', ...template.sections.flatMap((s) => [`- **${sectionTitle(s)}**`, '  - <point>'])] : sectionShape(template.sections)),
  ]
}

function perPerson(template: Template): string[] {
  const labels = template.sections.map((s) => `"- **${sectionTitle(s)}**"`)
  const listed = labels.length > 1 ? `${labels.slice(0, -1).join(', ')} and ${labels.at(-1)}` : labels[0]
  return [
    '- This was a standup. Write one "## " section per person who gave an update, named with only their name, in the order they spoke. Never a section for someone invited who gave no update.',
    `- In each, only these bullets: ${listed}, with what they said as "  - " bullets under each: short, one thing each, keeping names, numbers and dates. What goes under each:`,
    ...template.sections.map((s) => `  - "${sectionTitle(s)}"${described(s) ? `: ${described(s)}` : ''}`),
    '- Put something under a person only when the transcript makes clear it is theirs. What was decided for everyone, or can\'t be told whose it is, goes last as plain "- " bullets under "## Team".',
  ]
}

/** a whole bullet that says there was nothing to say; one with a fact in it ("Nothing ships until Friday") is kept */
const NOTHING = /^(?:none|n\/a|nothing|no (?:known |new |current |specific )?(?:blockers?|updates?|topics?|feedback|growth|commitments?|next steps|objections?|issues?|requests?|risks?|decisions?|quotes?|reactions?|pain points?|questions?|ideas?)|not (?:mentioned|discussed|stated|specified|applicable))(?: (?:was|were|to|at|this|the|in|during|for|now|yet|today|time|report|share|add|mentioned|discussed|reported|given|stated|shared|raised|specified|noted|made|meeting|transcript))*$/i
const BULLET = /^\s*[-*+]\s+/

/** A small model fills in the headings it has nothing for: those, and the bullets saying so, are taken out. */
export function withoutEmpty(md: string, template: Template): string {
  const people = template.layout === 'people'
  const labels = new Set(people ? template.sections.map((s) => sectionTitle(s).toLowerCase()) : [])
  /** also a placeholder of the shape, copied as it is */
  const saysNothing = (line: string) => {
    const text = line.replace(BULLET, '').trim(), plain = text.replace(/[*_()[\]]/g, '')
    // "Blocked: none"
    const colon = plain.indexOf(':'), said = colon !== -1 && labels.has(plain.slice(0, colon).trim().toLowerCase()) ? plain.slice(colon + 1) : plain
    return /^<[^>]*>$/.test(text) || NOTHING.test(said.replace(/[.!\s]+$/, '').trim())
  }
  const level = (l: string) => /^(#{1,6})\s/.exec(l)?.[1].length
  /** a standup's "- **Done**", which only names what is under it */
  const label = (l: string) => people && /^[-*+]\s+\*\*[^*]+\*\*:?\s*$/.test(l)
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
