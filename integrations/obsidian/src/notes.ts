// What a meeting's note says: its file name, the properties Yogurt owns and its text. Pure, so it is tested on its own.
import { meetingProperties, noteWithProperties, type MeetingProperties } from "../../../app/src/shared/frontMatter.ts";
export { yogurtIdOf } from "../../../app/src/shared/frontMatter.ts";

export type Meeting = {
  id: string;
  title: string;
  start: string;
  end?: string | null;
  calendar_event?: { title: string | null } | null;
  attendees: Array<{ name: string; email?: string | null }>;
  folders: Array<{ name: string }>;
};

/** The properties Yogurt writes. Every other property in a note is the person's and is never touched. */
export type Own = MeetingProperties;

const pad = (n: number) => String(n).padStart(2, "0");
const day = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export function ownProperties(m: Meeting): Own {
  return meetingProperties({
    id: m.id,
    startedAt: m.start,
    endedAt: m.end,
    eventTitle: m.calendar_event?.title,
    attendees: m.attendees,
  }, m.folders.map((f) => f.name));
}

/** "<title> <day>": nothing a file name can't hold, nor what breaks an Obsidian link ([ ] # ^ |) */
export function noteName(title: string, start: string): string {
  const clean = title
    .replace(/[\\/:*?"<>|[\]#^\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+|\.+$/g, "")
    .trim();
  // cut by whole characters, never through an emoji
  const short = Array.from(clean).slice(0, 80).join("").trim();
  return `${short || "Meeting"} ${day(new Date(start))}`;
}

/** The first path in the folder no other file has. taken: every path in the vault, lowercase (Mac and Windows ignore case). */
export function freePath(folder: string, stem: string, taken: Set<string>): string {
  for (let i = 1; ; i++) {
    const path = `${folder ? `${folder}/` : ""}${stem}${i === 1 ? "" : ` (${i})`}.md`;
    if (!taken.has(path.toLowerCase())) return path;
  }
}

/**
 * Export Markdown's text, without its transcript unless asked for. The transcript is always last: a heading, then a
 * speaker in bold with a time, like "**Dana Lund** (0:04)". The heading is in Yogurt's language, so it is found by that shape.
 */
export function noteBody(markdown: string, includeTranscript: boolean): string {
  // no title heading: Obsidian already shows the file name, which is the title, above the note
  const exported = markdown.replace(/^# [^\n]*\n+/, "");
  if (includeTranscript) return exported;
  const starts = [...exported.matchAll(/\n## [^\n]+\n\n\*\*[^\n]+\*\* \(\d+:\d\d(?::\d\d)?\)\n/g)];
  const at = starts.at(-1)?.index;
  return at === undefined ? exported : exported.slice(0, at);
}

/** The same property formatting and rewrite rules as Yogurt's folder export. */
export function noteContent(existing: string | undefined, own: Own, body: string): string {
  return noteWithProperties(existing, own, body);
}
