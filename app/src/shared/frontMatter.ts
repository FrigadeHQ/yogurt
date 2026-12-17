/** The folder export and Obsidian import share these properties and preserve every other property in a note. */
export type MeetingProperties = {
  'yogurt-id': string
  date: string
  end?: string
  'event-title'?: string
  attendees: string[]
  'attendee-emails': string[]
  folders: string[]
}

const pad = (n: number) => String(n).padStart(2, '0')
const localTime = (value: number | string) => {
  const d = new Date(value)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function meetingProperties(m: {
  id: string
  startedAt: number | string
  endedAt?: number | string | null
  eventTitle?: string | null
  attendees: Array<{ name: string; email?: string | null }>
}, folders: string[]): MeetingProperties {
  return {
    'yogurt-id': m.id,
    date: localTime(m.startedAt),
    ...(m.endedAt != null ? { end: localTime(m.endedAt) } : {}),
    ...(m.eventTitle?.trim() ? { 'event-title': m.eventTitle.trim() } : {}),
    attendees: m.attendees.map(a => a.name.trim()).filter(Boolean),
    'attendee-emails': m.attendees.map(a => a.email?.trim() ?? '').filter(Boolean),
    folders,
  }
}

// Quote YAML syntax, control characters and values that could be read as booleans, numbers or dates.
const needsQuotes = (s: string) => !s || /^[\s\-?:,[\]{}#&*!|>'"%@`]|\s$|:\s|\s#|:$|[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(s)
  || /^(true|false|yes|no|on|off|null|~|[-+]?\.(inf|nan))$/i.test(s) || !Number.isNaN(Number(s.replace(/_/g, '')))
  || /^[+-]?0[xob][\da-f_]+$|^[+-]?\d[\d_]*(?::\d[\d_]*)+(?:\.[\d_]*)?$|^\d{4}-\d{1,2}-\d{1,2}(?:[Tt\s]|$)/i.test(s)
const scalar = (s: string) => needsQuotes(s) ? JSON.stringify(s).replace(/[\u0085\u2028\u2029]/g, c => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`) : s

const frontMatter = (text: string) => /^---\r?\n([\s\S]*?\r?\n)?---[ \t]*(?:\r?\n|$)([\s\S]*)$/.exec(text)
const linesOf = (front: RegExpExecArray) => (front[1] ?? '').split(/\r?\n/).slice(0, -1)
const keyOf = (line: string) => {
  const m = /^(?:"([^"]*)"|'([^']*)'|([^\s#\-:'"][^:]*?))\s*:(?:\s|$)/.exec(line)
  return m ? m[1] ?? m[2] ?? m[3] : undefined
}

/** A note's id, including keys quoted or moved by Obsidian's Properties editor. */
export function yogurtIdOf(text: string): string | undefined {
  const front = frontMatter(text)
  for (const line of front ? linesOf(front) : []) {
    const m = /^(["']?)yogurt-id\1\s*:\s*(.*?)(?:\s+#.*)?$/.exec(line)
    if (m) return m[2].replace(/^(["'])(.*)\1$/, '$2') || undefined
  }
}

// start was written by an earlier folder export; date replaces it on the next rewrite.
const ownKeys = new Set(['yogurt-id', 'date', 'start', 'end', 'event-title', 'attendees', 'attendee-emails', 'folders'])

/** Replace our properties in place, remove stale optional keys, and keep the person's other lines and comments. */
export function keepFrontMatter(previous: string, generated: string): string {
  const old = frontMatter(previous), fresh = frontMatter(generated)
  if (!old || !fresh) return generated
  const replacements = new Map<string, string[]>()
  let block: string[] = []
  for (const line of linesOf(fresh)) {
    const key = keyOf(line)
    if (key !== undefined) { block = []; replacements.set(key, block) }
    block.push(line)
  }
  const out: string[] = [], written = new Set<string>()
  let skipping = false
  for (const line of linesOf(old)) {
    const key = keyOf(line)
    if (key === undefined) {
      if (!skipping || line.startsWith('#')) out.push(line)
      continue
    }
    skipping = ownKeys.has(key)
    if (!skipping) out.push(line)
    else if (!written.has(key)) {
      written.add(key)
      out.push(...replacements.get(key) ?? [])
    }
  }
  for (const [key, lines] of replacements) if (!written.has(key)) out.push(...lines)
  return ['---', ...out, '---', fresh[2]].join('\n')
}

export function noteWithProperties(existing: string | undefined, own: MeetingProperties, body: string): string {
  const lines = Object.entries(own).flatMap(([key, value]) => {
    if (Array.isArray(value)) return value.length ? [`${key}:`, ...value.map(v => `  - ${scalar(v)}`)] : [`${key}: []`]
    // These two values are dates; every other scalar is text.
    return [`${key}: ${key === 'date' || key === 'end' ? value : scalar(value)}`]
  })
  const generated = `---\n${lines.join('\n')}\n---\n\n${body}`
  return existing === undefined ? generated : keepFrontMatter(existing, generated)
}
