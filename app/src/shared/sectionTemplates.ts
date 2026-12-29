/**
 * Templates saved when one was a list of sections, each a name and a line on what goes in it, turned into the plain
 * text one is now (summaryTemplates.ts). Read only: nothing is saved this way any more, so these words never change and
 * are not translated. They are the ones the model was given for a section left as it came, which said more than the
 * line shown for it.
 */
const STEPS = 'what someone said they would do after the meeting, with a name and date for each.'
const SECTIONS: Record<string, [title: string, what: string]> = {
  steps: ['Next steps', STEPS],
  theirTopics: ['Their topics', 'what the other person brought up, with what was said and decided about each. Something I brought up goes here too when it fits nowhere else, saying who raised it.'],
  feedback: ['Feedback', 'feedback one of them gave the other, praise or criticism, saying who gave it to whom. An opinion about the work or about someone else is not feedback.'],
  growth: ['Growth', 'the other person’s career, skills, role or goals, only if they talked about it.'],
  commitments: ['Commitments', STEPS],
  done: ['Done', 'what they finished or worked on.'],
  next: ['Next', 'what they said they will do.'],
  blocked: ['Blocked', 'only what they said is in their way. A task that is merely unfinished is not blocked.'],
  needs: ['Needs', 'what they said they want to solve or get done, and why it matters to them.'],
  objections: ['Objections', 'doubts or concerns they raised, each with the answer it got, if any.'],
  budget: ['Budget and timing', 'prices, budget, contract terms and dates that were mentioned, saying who named them.'],
  buying: ['Decision process', 'who decides and who else is involved, the steps on their side, and other options they said they are considering.'],
  experience: ['Experience', 'past work, projects and skills the candidate described, with the concrete examples they gave.'],
  answers: ['Key answers', 'the main questions the candidate was asked, each with what they answered. Report the answer; never rate the candidate or say how well they did, unless someone said so.'],
  motivation: ['Motivation', 'why they said they want the role or are leaving another, and what they said they are looking for.'],
  theirQuestions: ['Their questions', 'what the candidate asked, and what they were told.'],
  progress: ['How it’s going', 'what works for the customer, how they use it, and results they mentioned.'],
  issues: ['Issues', 'problems the customer reported, each with where it stands.'],
  requests: ['Requests', 'what the customer asked for or wished existed, and why.'],
  background: ['Background', 'who the participant is, their role, and how they do this work today.'],
  painPoints: ['Pain points', 'what they said is hard, slow or annoying, with the example they gave and how they get around it.'],
  reactions: ['Reactions', 'what they said about an idea, design or product they were shown or told about, good and bad.'],
  quotes: ['Quotes', 'up to five telling sentences the participant said, copied word for word from the transcript in quotation marks. Never reword, shorten or join them.'],
  goals: ['Goals', 'what the project should achieve, and how they will know.'],
  scope: ['Scope', 'what is in, and what was left out or put off.'],
  timeline: ['Timeline', 'milestones and dates, as said.'],
  risks: ['Risks', 'risks, dependencies and questions left open.'],
  decisions: ['Decisions', 'only what someone clearly decided or agreed to, and why.'],
  wentWell: ['What went well', 'what people said went well.'],
  wentBadly: ['What didn’t go well', 'problems people named, with the causes they gave. Never blame a person for one unless they said it was theirs.'],
  ideas: ['Ideas to improve', 'changes people suggested for next time, saying which were agreed.'],
}
/** the sections each built-in template came with */
const CAME_WITH: Record<string, string[]> = {
  general: ['steps'],
  'one-on-one': ['theirTopics', 'feedback', 'growth', 'commitments'],
  standup: ['done', 'next', 'blocked'],
  sales: ['needs', 'objections', 'budget', 'buying', 'steps'],
  interview: ['experience', 'answers', 'motivation', 'theirQuestions', 'steps'],
  customer: ['progress', 'issues', 'requests', 'steps'],
  research: ['background', 'needs', 'painPoints', 'reactions', 'quotes'],
  planning: ['goals', 'scope', 'timeline', 'risks', 'decisions', 'steps'],
  retro: ['wentWell', 'wentBadly', 'ideas', 'steps'],
}

/**
 * The text that asks for the same summary. undefined: a built-in one with its sections as they came, which takes the
 * text it has now; null: these are no sections. texts: the built-in ones' own, by id.
 */
export function fromSections(id: string, sections: unknown, texts: Record<string, string>): string | undefined | null {
  if (!Array.isArray(sections) || (!sections.length && id !== 'general')) return null
  const lines: string[] = []
  let asTheyCame = sections.length === CAME_WITH[id]?.length
  for (const [i, x] of (sections as ({ key?: unknown; title?: unknown; about?: unknown } | null)[]).entries()) {
    if (!x || typeof x !== 'object') return null
    const { key, title, about } = x
    if (key !== undefined && (typeof key !== 'string' || !Object.hasOwn(SECTIONS, key))) return null
    if ((title !== undefined && typeof title !== 'string') || (about !== undefined && typeof about !== 'string')) return null
    if (title !== undefined || about !== undefined || key !== CAME_WITH[id]?.[i]) asTheyCame = false
    const came = key === undefined ? undefined : SECTIONS[key], name = title ?? came?.[0], what = about ?? came?.[1]
    if (!name?.trim()) return null
    lines.push(what?.trim() ? `${name.trim()}: ${what.trim()}` : name.trim())
  }
  if (asTheyCame) return undefined
  const list = lines.join('\n'), paragraphs = (texts[id] ?? '').split('\n\n')
  // its topics, without the next steps it ends with
  if (id === 'general') return [...paragraphs.slice(0, -1), ...(lines.length ? [`After the topics, add these sections, in this order:\n${list}`] : [])].join('\n\n')
  if (id === 'standup') return [paragraphs[0], `Under each person, group short points into these, in this order, and keep names, numbers and dates:\n${list}`, paragraphs.at(-1)].join('\n\n')
  return `${id === 'one-on-one' ? 'This is a 1:1 between two people. ' : ''}Split this into these sections, in this order:\n${list}`
}
