// Import: one note per Yogurt meeting, found again by its yogurt-id wherever the person moved or renamed it.
import { freePath, noteBody, noteContent, noteName, ownProperties, type Meeting } from "./notes.ts";
import type { Yogurt } from "./yogurt.ts";

/** What import needs from the vault: every note with the yogurt-id in its properties, and reading and writing files. */
export type Vault = {
  notes(): Array<{ path: string; id?: string }>;
  read(path: string): Promise<string>;
  write(path: string, text: string): Promise<void>;
  create(path: string, text: string): Promise<void>;
};

const PAGE = 100;

/** Every meeting, newest first, a page at a time. */
async function allMeetings(yogurt: Pick<Yogurt, "call">): Promise<Meeting[]> {
  const all: Meeting[] = [];
  for (;;) {
    const before = all.at(-1)?.start;
    const page = JSON.parse(await yogurt.call("list_meetings", { limit: PAGE, ...(before ? { before } : {}) })) as Meeting[];
    all.push(...page);
    if (page.length < PAGE) return all;
  }
}

export async function importMeetings(
  yogurt: Pick<Yogurt, "call">,
  vault: Vault,
  settings: { folder: string; includeTranscript: boolean },
): Promise<{ created: number; updated: number }> {
  const meetings = await allMeetings(yogurt);
  const notes = vault.notes();
  const byId = new Map(notes.flatMap((n) => (n.id ? [[n.id, n.path] as const] : [])));
  const taken = new Set(notes.map((n) => n.path.toLowerCase()));
  let created = 0;
  let updated = 0;
  for (const m of meetings) {
    const body = noteBody(await yogurt.call("export_meeting", { id: m.id }), settings.includeTranscript);
    const path = byId.get(m.id);
    if (path) {
      const before = await vault.read(path);
      const after = noteContent(before, ownProperties(m), body);
      if (after === before) continue;
      await vault.write(path, after);
      updated++;
    } else {
      const fresh = freePath(settings.folder, noteName(m.title, m.start), taken);
      await vault.create(fresh, noteContent(undefined, ownProperties(m), body));
      taken.add(fresh.toLowerCase());
      created++;
    }
  }
  return { created, updated };
}
