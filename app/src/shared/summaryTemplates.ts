import { msg } from './i18n'

/**
 * The shapes a summary can be written in: the built-in ones, as the person changed them in Settings → Summary options,
 * and their own. Only what differs from the built-in ones is kept in settings.json.
 */

/** 'general', another built-in one, or the id of one the person made */
export type TemplateId = string
export const isTemplateId = (x: unknown): x is TemplateId => typeof x === 'string' && /^[\w-]{1,64}$/.test(x)

/** steps: what people said they will do, written as "**Name:** task" and looked for a second time (notes/enhance.ts) */
type SectionText = { title: string; about: string; steps?: true }
export const SECTIONS = {
  steps: { title: msg('Next steps'), about: msg('Who will do what, and by when.'), steps: true },
  theirTopics: { title: msg('Their topics'), about: msg('What the other person brought up, and what came of it.') },
  feedback: { title: msg('Feedback'), about: msg('Praise or criticism one gave the other.') },
  growth: { title: msg('Growth'), about: msg('Their career, skills, role or goals.') },
  commitments: { title: msg('Commitments'), about: msg('What each of you said you would do.'), steps: true },
  done: { title: msg('Done'), about: msg('What they finished or worked on.') },
  next: { title: msg('Next'), about: msg('What they will do next.') },
  blocked: { title: msg('Blocked'), about: msg('What they said is in their way.') },
  needs: { title: msg('Needs'), about: msg('What they want to solve, and why it matters to them.') },
  objections: { title: msg('Objections'), about: msg('Doubts they raised, and how each was answered.') },
  budget: { title: msg('Budget and timing'), about: msg('Prices, budget and dates that were mentioned.') },
  buying: { title: msg('Decision process'), about: msg('Who decides, how, and what else they are considering.') },
  experience: { title: msg('Experience'), about: msg('Past work and skills the candidate described.') },
  answers: { title: msg('Key answers'), about: msg('What was asked, and what the candidate answered.') },
  motivation: { title: msg('Motivation'), about: msg('Why they want the role, and what they are looking for.') },
  theirQuestions: { title: msg('Their questions'), about: msg('What the candidate asked, and what they were told.') },
  progress: { title: msg('How it’s going'), about: msg('What works for the customer, and results they mentioned.') },
  issues: { title: msg('Issues'), about: msg('Problems the customer reported, and where each stands.') },
  requests: { title: msg('Requests'), about: msg('What the customer asked for.') },
  background: { title: msg('Background'), about: msg('Who they are, and how they work today.') },
  painPoints: { title: msg('Pain points'), about: msg('What is hard for them, and how they get around it.') },
  reactions: { title: msg('Reactions'), about: msg('What they said about ideas or designs they were shown.') },
  quotes: { title: msg('Quotes'), about: msg('Telling sentences, word for word.') },
  goals: { title: msg('Goals'), about: msg('What the project should achieve.') },
  scope: { title: msg('Scope'), about: msg('What is in, and what is left out.') },
  timeline: { title: msg('Timeline'), about: msg('Milestones and dates.') },
  risks: { title: msg('Risks'), about: msg('Risks, dependencies and open questions.') },
  decisions: { title: msg('Decisions'), about: msg('What was clearly decided, and why.') },
  wentWell: { title: msg('What went well'), about: msg('What people were happy with.') },
  wentBadly: { title: msg('What didn’t go well'), about: msg('Problems people named, and causes they gave.') },
  ideas: { title: msg('Ideas to improve'), about: msg('Changes people suggested.') },
} satisfies Record<string, SectionText>
export type SectionKey = keyof typeof SECTIONS

/** key: a built-in section, whose own words show in the person's language; title and about only where they were changed */
export type TemplateSection = { key?: SectionKey; title?: string; about?: string }
/**
 * layout: 'topics' starts with a section per topic, before its own ones; 'people' repeats its sections under each
 * person. when: the meetings it is for, which the AI goes by to choose one (main/notes/chooseTemplate.ts); a built-in
 * one has it only where it was changed, and one left empty is only ever picked by hand.
 */
export type Template = { id: TemplateId; name: string; custom?: true; changed?: true; layout: 'topics' | 'people' | 'sections'; sections: TemplateSection[]; when?: string }
/** what a page sends to save: no id is a new one, and a built-in one keeps its name */
export type TemplateInput = { id?: TemplateId; name: string; sections: TemplateSection[]; when?: string }

type Translate = (text: string) => string
const builtInSection = (s: TemplateSection): SectionText | undefined => (s.key ? SECTIONS[s.key] : undefined)
/** in English, for the model; a page passes its own t */
export const sectionTitle = (s: TemplateSection, translate: Translate = msg): string => s.title ?? translate(builtInSection(s)?.title ?? '')
export const sectionAbout = (s: TemplateSection, translate: Translate = msg): string => s.about ?? translate(builtInSection(s)?.about ?? '')
/** once they say themselves what goes in it, it is written their way */
export const listsSteps = (s?: TemplateSection): boolean => !!s && s.about === undefined && !!builtInSection(s)?.steps

const builtIn = (id: TemplateId, name: string, sections: SectionKey[], layout: Template['layout'] = 'sections'): Template =>
  ({ id, name, layout, sections: sections.map((key) => ({ key })) })
export const BUILT_IN_TEMPLATES: readonly Template[] = [
  builtIn('general', msg('General'), ['steps'], 'topics'),
  builtIn('one-on-one', '1:1', ['theirTopics', 'feedback', 'growth', 'commitments']),
  builtIn('standup', msg('Standup'), ['done', 'next', 'blocked'], 'people'),
  builtIn('sales', msg('Sales call'), ['needs', 'objections', 'budget', 'buying', 'steps']),
  builtIn('interview', msg('Interview'), ['experience', 'answers', 'motivation', 'theirQuestions', 'steps']),
  builtIn('customer', msg('Customer check-in'), ['progress', 'issues', 'requests', 'steps']),
  builtIn('research', msg('User research'), ['background', 'needs', 'painPoints', 'reactions', 'quotes']),
  builtIn('planning', msg('Project planning'), ['goals', 'scope', 'timeline', 'risks', 'decisions', 'steps']),
  builtIn('retro', msg('Retrospective'), ['wentWell', 'wentBadly', 'ideas', 'steps']),
]
const WHEN: Record<TemplateId, string> = {
  general: msg('Any meeting the other templates don’t clearly fit.'),
  'one-on-one': msg('Two colleagues, such as a manager and a report, talk about work, feedback and growth.'),
  standup: msg('A team shares short updates: what’s done, what’s next and what’s blocked.'),
  sales: msg('Someone presents or sells a product to a potential customer: needs, pricing or a deal.'),
  // interviews that are not for hiring would otherwise be taken for one
  interview: msg('A candidate is interviewed for a job. Not user, press or exit interviews.'),
  customer: msg('A check-in with an existing customer about how things are going, problems and requests.'),
  research: msg('A user interview or usability test, to learn how people work and what they need. Not selling or hiring.'),
  planning: msg('A team plans a project or sprint: goals, scope, timeline and risks.'),
  retro: msg('A team looks back at finished work: what went well, what didn’t and what to change.'),
}
export const builtInTemplate = (id: TemplateId): Template | undefined => BUILT_IN_TEMPLATES.find((x) => x.id === id)
/** the template with this id; general for one that was deleted */
export const templateIn = (templates: readonly Template[], id?: TemplateId): Template => templates.find((x) => x.id === id) ?? templates.find((x) => x.id === 'general') ?? BUILT_IN_TEMPLATES[0]
/** in English, or a page's language with its t; a name they gave is never translated */
export const templateName = (x: Template, translate: Translate = msg): string => (x.custom ? x.name : translate(x.name))
/** when to use it, the same way */
export const templateWhen = (x: Template, translate: Translate = msg): string => x.when ?? (x.custom ? '' : translate(WHEN[x.id] ?? ''))

export const MAX_TEMPLATES = 50, MAX_SECTIONS = 12
export const MAX_NAME = 40, MAX_SECTION = 60, MAX_ABOUT = 240, MAX_WHEN = 300

/** one plain line: these words go into a prompt, as a heading or beside one */
export const templateText = (s: string): string => s.normalize('NFC').replace(/[\p{Cc}\s]+/gu, ' ').trim()
const headingText = (s: string) => templateText(s.replace(/["<>]/g, '')).replace(/^[#\s]+/, '')
const fold = (s: string): string => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().trim()

export type TemplateProblem = 'invalid' | 'name' | 'name-taken' | 'no-sections' | 'section-name' | 'section-twice' | 'full'

/** what saving one gives back: every template as it is now, or why it wasn't saved */
export type TemplateSaved = { id: TemplateId; templates: Template[]; problem?: never } | { problem: TemplateProblem; id?: never; templates?: never }

/**
 * A template as it is kept, or why it can't be. translate: the language in use, so two names that read the same in it
 * are caught; without it (reading saved ones) they are not looked for, or a change of language could lose a template.
 */
export function checkTemplate(input: unknown, templates: readonly Template[], translate?: Translate): { template: Template; problem?: never } | { problem: TemplateProblem; template?: never } {
  const x = input as Partial<TemplateInput> | null
  if (!x || typeof x !== 'object' || typeof x.name !== 'string' || !Array.isArray(x.sections) || (x.when !== undefined && typeof x.when !== 'string')) return { problem: 'invalid' }
  const was = x.id === undefined ? undefined : templates.find((y) => y.id === x.id)
  if (x.id !== undefined && !was) return { problem: 'invalid' }
  if (!was && templates.filter((y) => y.custom).length >= MAX_TEMPLATES) return { problem: 'full' }
  const custom = !was || !!was.custom, same = (a: string, b: string) => fold(a) === fold(b)
  const name = was && !custom ? was.name : templateText(x.name)
  if (custom) {
    if (!name) return { problem: 'name' }
    if (name.length > MAX_NAME) return { problem: 'invalid' }
    if (translate && templates.some((y) => y !== was && same(templateName(y, translate), name))) return { problem: 'name-taken' }
  }
  const sections: TemplateSection[] = []
  for (const s of x.sections as unknown[]) {
    const section = cleanSection(s)
    if (!section) return { problem: 'invalid' }
    if (!sectionTitle(section)) return { problem: 'section-name' }
    if (translate && sections.some((other) => same(sectionTitle(other, translate), sectionTitle(section, translate)))) return { problem: 'section-twice' }
    sections.push(section)
  }
  if (sections.length > MAX_SECTIONS) return { problem: 'invalid' }
  if (!sections.length && was?.layout !== 'topics') return { problem: 'no-sections' }
  const when = x.when === undefined ? undefined : templateText(x.when)
  if ((when?.length ?? 0) > MAX_WHEN) return { problem: 'invalid' }
  return { template: { id: was?.id ?? '', name, ...(custom ? { custom: true as const } : {}), layout: was?.layout ?? 'sections', sections, ...(when !== undefined ? { when } : {}) } }
}

function cleanSection(x: unknown): TemplateSection | undefined {
  if (!x || typeof x !== 'object') return
  const { key, title, about } = x as Record<string, unknown>
  if (key !== undefined && (typeof key !== 'string' || !Object.hasOwn(SECTIONS, key))) return
  if ((title !== undefined && typeof title !== 'string') || (about !== undefined && typeof about !== 'string')) return
  const name = title === undefined ? undefined : headingText(title), what = about === undefined ? undefined : templateText(about)
  if ((name?.length ?? 0) > MAX_SECTION || (what?.length ?? 0) > MAX_ABOUT) return
  return { ...(key ? { key: key as SectionKey } : {}), ...(name !== undefined ? { title: name } : {}), ...(what !== undefined ? { about: what } : {}) }
}

/** settings.json's templates: the built-in ones that were changed, and the person's own */
export type SavedTemplate = Pick<Template, 'id' | 'sections' | 'when'> & { name?: string }

/** Every template there is, in the order shown: the built-in ones, then their own. A saved one that can't be read is left out. */
export function templatesOf(saved: unknown): Template[] {
  let templates: Template[] = [...BUILT_IN_TEMPLATES]
  for (const x of Array.isArray(saved) ? saved as (Partial<SavedTemplate> | null)[] : []) {
    if (!x || !isTemplateId(x.id)) continue
    const id = x.id, was = builtInTemplate(id)
    if (!was && templates.some((y) => y.id === id)) continue
    const { template } = checkTemplate({ name: x.name ?? '', sections: x.sections, when: x.when, ...(was ? { id } : {}) }, templates)
    if (!template) continue
    if (was) templates = templates.map((y) => (y.id === id ? { ...template, changed: true } : y))
    else templates.push({ ...template, id })
  }
  return templates
}

/** what of them settings.json keeps: nothing for a built-in one that is as it came */
export function savedTemplates(templates: readonly Template[]): SavedTemplate[] {
  const asItCame = (x: Template) => { const was = builtInTemplate(x.id); return !!was && x.when === undefined && JSON.stringify(x.sections) === JSON.stringify(was.sections) }
  return templates.filter((x) => !asItCame(x)).map((x) => ({ id: x.id, ...(x.custom ? { name: x.name } : {}), sections: x.sections, ...(x.when !== undefined ? { when: x.when } : {}) }))
}
