import type { ChatModelFunctions } from 'node-llama-cpp'
import type { AskAction, AgentMeeting } from '../../shared/askAgent'
import type { Store } from '../store'
import { renameMeeting, TITLE_MAX } from '../meeting'

// As with date parsing, an English request can skip the usual evidence search.
// Other phrasings still reach the model with the same permissions. "Give me the title of…" asks for an answer, not a change.
const LEAD = /^(?:(?:(?:can|could|would|will) you|please|hey|let['’]s|i want (?:you )?to)[, ]+)*/i
const CHANGE = /^(?:rename|retitle|(?:give|set|change|update|improve|make)(?! me\b)\b.*\btitle\b|(?:give|set|change|update|improve)(?! me\b)\b.*\b(?:meeting|note|this|it)\b.*\bname\b|(?:set|change|update|improve) (?:the|its) name\b|(?:call|title|name) (?:it|this)\b)/i
export const titleRequest = (question: string) => CHANGE.test(question.replace(LEAD, ''))

export const moveRequest = (question: string) => /^(?:move|file) (?:this(?: meeting| note)?|it|the (?:meeting|note)) (?:to|into|in)\b/i.test(question.replace(LEAD, ''))

export type MoveLookup = Pick<Store, 'meeting' | 'folders' | 'folderMeetingIds'>

// Resolve an existing, unambiguous destination both when asking and when the person agrees.
export function moveTarget(store: MoveLookup, id: string, name: string) {
  const meeting = store.meeting(id)
  if (!meeting || meeting.trashedAt != null) return
  const matches = store.folders().filter(f => f.name.toLowerCase() === name.toLowerCase())
  if (matches.length !== 1 || store.folderMeetingIds(matches[0].id).includes(id)) return
  return { meeting, folder: matches[0] }
}

export type SaveAction = (action: AskAction, meeting: AgentMeeting) => void
type Action = { tool: ChatModelFunctions[string] } & (
  | { kind: 'rename'; needsApproval: false; apply(meetingId: string, args: unknown, save: SaveAction): string }
  | { kind: 'move'; needsApproval: true; propose(meetingId: string, args: unknown, save: SaveAction, store: MoveLookup): string }
)

export const actions: Record<string, Action> = {
  rename_meeting: {
    kind: 'rename', needsApproval: false,
    tool: {
      description: 'Rename the open meeting only when the current user asks for a new title. Use their title or choose a short, specific one from the notes if asked.',
      params: { type: 'object', properties: { title: { type: 'string', minLength: 1, maxLength: TITLE_MAX } }, required: ['title'] },
    },
    apply(id, args, save) {
      if (!args || typeof args !== 'object' || Array.isArray(args) || Object.keys(args).length !== 1 || !Object.hasOwn(args, 'title')) return 'Provide only the new title.'
      const { title } = args as { title: unknown }
      if (typeof title !== 'string' || !title.trim() || title.trim().length > TITLE_MAX) return `Use a nonempty title up to ${TITLE_MAX} characters.`
      const meeting = renameMeeting(id, title, (before, title) => {
        save({ kind: 'rename', meetingId: id, before: { title: before.title, titleSource: before.titleSource }, title },
          { meetingId: id, title, startedAt: before.startedAt })
      })
      return meeting ? `Renamed the open meeting to ${JSON.stringify(meeting.title)}.` : 'The title was not changed.'
    },
  },
  move_meeting: {
    kind: 'move', needsApproval: true,
    tool: {
      description: 'Propose moving the open meeting to an existing folder named by the user. The person must approve it first.',
      params: { type: 'object', properties: { folder: { type: 'string', minLength: 1, maxLength: 200 } }, required: ['folder'] },
    },
    propose(id, args, save, store) {
      if (!args || typeof args !== 'object' || Array.isArray(args) || Object.keys(args).length !== 1 || !Object.hasOwn(args, 'folder')) return 'Provide only the folder name.'
      const { folder } = args as { folder: unknown }
      if (typeof folder !== 'string' || !folder.trim() || folder.length > 200) return 'Provide a valid folder name.'
      const target = moveTarget(store, id, folder.trim())
      if (!target) return 'No unique, available destination was found. The meeting was not moved.'
      save({ kind: 'move', meetingId: id, folderId: target.folder.id, folderName: target.folder.name },
        { meetingId: id, title: target.meeting.title, startedAt: target.meeting.startedAt })
      return 'Awaiting approval. The meeting has not been moved.'
    },
  },
}

export const actionTools = Object.fromEntries(Object.entries(actions).map(([name, a]) => [name, a.tool]))
