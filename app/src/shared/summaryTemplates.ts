import { msg } from './i18n'
import { fromSections } from './sectionTemplates'

/**
 * How a summary can be written: the built-in templates, as the person changed them in Settings → Summary options, and
 * their own. Only what differs from the built-in ones is kept in settings.json. A built-in one missing from a list of
 * templates was deleted.
 */

/** 'general', another built-in one, or the id of one the person made */
export type TemplateId = string
export const isTemplateId = (x: unknown): x is TemplateId => typeof x === 'string' && /^[\w-]{1,64}$/.test(x)

/**
 * text: how to write the summary, in plain words, given to the model as it is (main/notes/templates.ts). when: the
 * meetings it is for, which the AI goes by to choose one (main/notes/chooseTemplate.ts); one left empty is only ever
 * picked by hand. A built-in one has either only where it was changed, so the rest follows the app.
 */
export type Template = { id: TemplateId; name: string; custom?: true; changed?: true; text?: string; when?: string }
/** what a page sends to save: no id is a new one, and a built-in one keeps its name */
export type TemplateInput = { id?: TemplateId; name: string; text?: string; when?: string }

type Translate = (text: string) => string

export const BUILT_IN_TEMPLATES: readonly Template[] = [
  { id: 'general', name: msg('General') },
  { id: 'one-on-one', name: '1:1' },
  { id: 'standup', name: msg('Standup') },
  { id: 'sales', name: msg('Sales call') },
  { id: 'interview', name: msg('Interview') },
  { id: 'customer', name: msg('Customer check-in') },
  { id: 'research', name: msg('User research') },
  { id: 'planning', name: msg('Project planning') },
  { id: 'retro', name: msg('Retrospective') },
]
/**
 * Everything that makes a template what it is stands here, where the person can read and change it. The rules every
 * summary follows are in main/notes/templates.ts. General's last paragraph and the standup's first and last ones are
 * also used by sectionTemplates.ts. In English in every language, so not marked for translation.
 */
const TEXT: Record<TemplateId, string> = {
  general: 'Start with a section for each topic that was discussed, most important first. Name each one in a few specific words, like “Pricing for Acme renewal”, never “Discussion” or “Updates”. Bring together what was said about a topic at different times. When people took turns giving updates, make a section for each person instead.\n\nUnder each topic, write what was said, found, proposed or decided, and why. Keep the names, numbers, prices and dates, and who said it when that matters. Say plainly what was decided and what is still open.\n\nKeep to the work. Leave out small talk and personal matters, unless the meeting was about them.\n\nFinish with next steps: who will do what, and by when.',
  'one-on-one': 'This is a 1:1 between two people. Split it into their topics, feedback, growth and commitments.\n\nTheir topics are what the other person brought up, with what was said and decided about each. If I brought up something that fits nowhere else, put it here too and say who raised it.\n\nFeedback is praise or criticism one of us gave the other, and who gave it. An opinion about the work or about someone else is not feedback.\n\nGrowth is their career, skills, role or goals, only if they talked about it.\n\nFinish with commitments: what each of us said we would do, with a name and date for each.',
  standup: 'This is a standup. Make a section for each person who gave an update, named with only their name, in the order they spoke. Skip anyone who was invited but gave no update.\n\nUnder each person, group short points into Done, Next and Blocked, and keep names, numbers and dates. Blocked is only what they said is in their way. A task that is just unfinished is not blocked.\n\nOnly put something under a person when it is clearly theirs. Finish with a section called “Team” for what was decided for everyone, or when it isn’t clear whose it is.',
  sales: 'Split this into what they need, their objections, budget and timing, and who decides.\n\nFor what they need, include why it matters to them. For each objection, include how we answered it. For budget and timing, note the prices, contract terms and dates that came up, and who named them. For who decides, include everyone involved, the steps on their side and other options they are considering.\n\nFinish with next steps, with a name and date for each.',
  interview: 'This is a job interview. Split it into the candidate’s experience, their key answers, their motivation and their questions.\n\nFor experience, cover past work, projects and skills, with the examples they gave. For key answers, give each main question with what they answered. Report the answer, and never rate the candidate unless someone did. For motivation, say why they want the role or are leaving another, and what they are looking for. For their questions, include what they were told.\n\nFinish with next steps, with a name and date for each.',
  customer: 'Split this into how it’s going, issues and requests.\n\nFor how it’s going, cover what works for the customer, how they use it and any results they mentioned. For each issue, say what the problem is and where it stands. For each request, say what they asked for and why.\n\nFinish with next steps, with a name and date for each.',
  research: 'Split this into background, needs, pain points, reactions and quotes.\n\nFor background, say who the participant is, their role and how they do this work today. For needs, say what they want to get done and why it matters to them. For each pain point, include the example they gave and how they get around it. For reactions, cover what they said about ideas, designs or products they were shown, good and bad.\n\nFinish with up to five telling quotes, copied word for word from the transcript in quotation marks. Never reword, shorten or join them.',
  planning: 'Split this into goals, scope, timeline, risks and decisions.\n\nFor goals, say what the project should achieve and how we will know. For scope, say what is in and what was left out or put off. For the timeline, list milestones and dates as they were said. For risks, include dependencies and open questions. For decisions, include only what was clearly decided, and why.\n\nFinish with next steps, with a name and date for each.',
  retro: 'Split this into what went well, what didn’t go well and ideas to improve.\n\nFor what didn’t go well, include the causes people gave, and never blame a person for one unless they said it was theirs. For ideas, say which ones were agreed.\n\nFinish with next steps, with a name and date for each.',
}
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
/** any but General: that one is used when the AI is unsure or choosing fails */
export const canDelete = (id: TemplateId): boolean => id !== 'general'
/** the built-in ones that were deleted */
export const deletedTemplates = (templates: readonly Template[]): Template[] => BUILT_IN_TEMPLATES.filter((x) => !templates.some((y) => y.id === x.id))
/** the template with this id; general for one that was deleted */
export const templateIn = (templates: readonly Template[], id?: TemplateId): Template => templates.find((x) => x.id === id) ?? templates.find((x) => x.id === 'general') ?? BUILT_IN_TEMPLATES[0]
/** in English, for the model, or a page's language with its t; a name they gave is never translated */
export const templateName = (x: Template, translate: Translate = msg): string => (x.custom ? x.name : translate(x.name))
/** how to write the summary: a built-in one's is in English on a page as well */
export const templateText = (x: Template): string => x.text ?? (x.custom ? '' : TEXT[x.id] ?? '')
/** when to use it, in English or a page's language like the name */
export const templateWhen = (x: Template, translate: Translate = msg): string => x.when ?? (x.custom ? '' : translate(WHEN[x.id] ?? ''))

/** MAX_TEXT holds the longest template the sections form could make (sectionTemplates.ts) */
export const MAX_TEMPLATES = 50, MAX_NAME = 40, MAX_TEXT = 5000, MAX_WHEN = 300

/** one plain line: these words go into a prompt */
const oneLine = (s: string): string => s.normalize('NFC').replace(/[\p{Cc}\s]+/gu, ' ').trim()
/** their paragraphs and lists stay as they typed them */
export const cleanText = (s: string): string => s.normalize('NFC').replace(/\r\n?/g, '\n').replace(/[^\P{Cc}\n\t]/gu, '').replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim()
const fold = (s: string): string => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().trim()

export type TemplateProblem = 'invalid' | 'name' | 'name-taken' | 'text' | 'full'

/** what saving one gives back: every template as it is now, or why it wasn't saved */
export type TemplateSaved = { id: TemplateId; templates: Template[]; problem?: never } | { problem: TemplateProblem; id?: never; templates?: never }

/**
 * A template as it is kept, or why it can't be. translate: the language in use, so two names that read the same in it
 * are caught; without it (reading saved ones) they are not looked for, or a change of language could lose a template.
 */
export function checkTemplate(input: unknown, templates: readonly Template[], translate?: Translate): { template: Template; problem?: never } | { problem: TemplateProblem; template?: never } {
  const x = input as Partial<TemplateInput> | null
  if (!x || typeof x !== 'object' || typeof x.name !== 'string' || (x.text !== undefined && typeof x.text !== 'string') || (x.when !== undefined && typeof x.when !== 'string')) return { problem: 'invalid' }
  const was = x.id === undefined ? undefined : templates.find((y) => y.id === x.id)
  if (x.id !== undefined && !was) return { problem: 'invalid' }
  if (!was && templates.filter((y) => y.custom).length >= MAX_TEMPLATES) return { problem: 'full' }
  const custom = !was || !!was.custom
  const name = was && !custom ? was.name : oneLine(x.name)
  if (custom) {
    if (!name) return { problem: 'name' }
    if (name.length > MAX_NAME) return { problem: 'invalid' }
    // a name it already had is fine: a built-in one that was brought back can have the same
    if (translate && fold(name) !== fold(was?.name ?? '') && templates.some((y) => y !== was && fold(templateName(y, translate)) === fold(name))) return { problem: 'name-taken' }
  }
  const text = x.text === undefined ? undefined : cleanText(x.text), when = x.when === undefined ? undefined : oneLine(x.when)
  // with nothing to go by the model would make up a format of its own; Reset brings a built-in one's text back
  if (text === '' || (custom && text === undefined)) return { problem: 'text' }
  if ((text?.length ?? 0) > MAX_TEXT || (when?.length ?? 0) > MAX_WHEN) return { problem: 'invalid' }
  return { template: { id: was?.id ?? '', name, ...(custom ? { custom: true as const } : {}), ...(text !== undefined ? { text } : {}), ...(when !== undefined ? { when } : {}) } }
}

/** settings.json's templates, and a backup's: the built-in ones that were changed or deleted, and the person's own */
export type SavedTemplate = Pick<Template, 'id' | 'text' | 'when'> & { name?: string; deleted?: true }

/** Every template there is, in the order shown: the built-in ones, then their own. A saved one that can't be read is left out. */
export function templatesOf(saved: unknown): Template[] {
  let templates: Template[] = [...BUILT_IN_TEMPLATES]
  for (const x of Array.isArray(saved) ? saved as (Partial<SavedTemplate> & { sections?: unknown } | null)[] : []) {
    if (!x || !isTemplateId(x.id)) continue
    const id = x.id, was = builtInTemplate(id)
    if (!was && templates.some((y) => y.id === id)) continue
    if (was && x.deleted === true) {
      if (canDelete(id)) templates = templates.filter((y) => y.id !== id)
      continue
    }
    // saved when a template was a list of sections
    const old = x.text === undefined && x.sections !== undefined ? fromSections(id, x.sections, TEXT) : undefined
    if (old === null) continue
    const { template } = checkTemplate({ name: x.name ?? '', text: x.text ?? old, when: x.when, ...(was ? { id } : {}) }, templates)
    if (!template) continue
    if (was) templates = templates.map((y) => (y.id === id ? (asItCame(template) ? was : { ...template, changed: true }) : y))
    else templates.push({ ...template, id })
  }
  return templates
}

/** a built-in one nobody changed */
const asItCame = (x: Template) => !x.custom && x.text === undefined && x.when === undefined

/** what of them settings.json keeps: nothing for a built-in one that is as it came */
export function savedTemplates(templates: readonly Template[]): SavedTemplate[] {
  return [
    ...deletedTemplates(templates).map((x) => ({ id: x.id, deleted: true as const })),
    ...templates.filter((x) => !asItCame(x)).map((x) => ({ id: x.id, ...(x.custom ? { name: x.name } : {}), ...(x.text !== undefined ? { text: x.text } : {}), ...(x.when !== undefined ? { when: x.when } : {}) })),
  ]
}
