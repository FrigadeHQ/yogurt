import assert from "node:assert/strict";
import { test } from "node:test";
import {
  freePath,
  noteBody,
  noteContent,
  noteName,
  ownProperties,
  yogurtIdOf,
} from "../src/notes.ts";

process.env.TZ = "UTC";

const meeting = {
  id: "m-1",
  title: "Budget review: Q3/Q4",
  start: "2026-11-03T15:00:00.000Z",
  attendees: [{ name: "Priya Nair" }, { name: "Dana Lund" }],
  folders: [{ name: "Planning" }],
};
const own = ownProperties(meeting);
const exported =
  "# Budget review: Q3/Q4\n\nNovember 3, 2026 at 3:00 PM\n\n## Decisions\n\n- Launch moves to March.\n\n## Transcript\n\n**Priya Nair** (0:04)\n\nLet us move the launch to March.\n";

test("a new note: Yogurt's properties, then the meeting", () => {
  assert.equal(
    noteContent(undefined, own, "# Body\n"),
    "---\nyogurt-id: m-1\ndate: 2026-11-03T15:00\nattendees:\n  - Priya Nair\n  - Dana Lund\nattendee-emails: []\nfolders:\n  - Planning\n---\n\n# Body\n",
  );
});

test("an empty list is written the way Obsidian writes it", () => {
  const lone = ownProperties({ ...meeting, attendees: [], folders: [] });
  assert.match(noteContent(undefined, lone, ""), /attendees: \[\]\nattendee-emails: \[\]\nfolders: \[\]\n/);
});

test("names that YAML would misread are quoted", () => {
  const odd = ownProperties({
    ...meeting,
    attendees: [{ name: "No" }, { name: "Okafor, Riley" }, { name: "#team" }, { name: "2024" }],
    folders: [{ name: "Clients: Acme" }],
  });
  const text = noteContent(undefined, odd, "");
  assert.match(text, /  - "No"\n  - Okafor, Riley\n  - "#team"\n  - "2024"\n/);
  assert.match(text, /  - "Clients: Acme"\n/);
});

test("end and calendar title use the same date and text formats, with emails in their own list", () => {
  const properties = ownProperties({ ...meeting, end: "2026-11-03T16:30:00.000Z", calendar_event: { title: " Clients: Q3 " },
    attendees: [{ name: " Smith, Jane ", email: " jane@example.com " }, { name: "Dana", email: null }, { name: "", email: "only@example.com" }] });
  assert.deepEqual(properties, {
    "yogurt-id": "m-1", date: "2026-11-03T15:00", end: "2026-11-03T16:30", "event-title": "Clients: Q3",
    attendees: ["Smith, Jane", "Dana"], "attendee-emails": ["jane@example.com", "only@example.com"], folders: ["Planning"],
  });
  assert.match(noteContent(undefined, properties, ""), /end: 2026-11-03T16:30\nevent-title: "Clients: Q3"\n/);
  const absent = ownProperties({ ...meeting, end: null, calendar_event: null });
  assert.ok(!("end" in absent) && !("event-title" in absent));
});

test("dates, numbers and line separators stay text while ordinary names stay unquoted", () => {
  const values = ["2026-11-03", "2026-11-03T15:00", "0xFF", "1_000", ".NaN", "12:30", "a\rb", "a\tb", "a\u0085b", "a\u2028b", "a\u2029b", "a: \"b\"\n---"];
  const text = noteContent(undefined, ownProperties({ ...meeting, folders: values.map((name) => ({ name })) }), "");
  for (const value of values) {
    const quoted = JSON.stringify(value).replace(/[\u0085\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
    assert.ok(text.includes(`  - ${quoted}\n`), value);
  }
  const simple = noteContent(undefined, ownProperties({ ...meeting, id: "0881e9df-94f8-4cbd-8c41-651570e2b4bb", folders: [{ name: "Q3 planning" }] }), "");
  assert.match(simple, /yogurt-id: 0881e9df-94f8-4cbd-8c41-651570e2b4bb\n/);
  assert.match(simple, /  - Q3 planning\n/);
});

test("rewriting removes legacy and stale optional properties but keeps nested user values and comments", () => {
  const before = ["---", '"yogurt-id": "m-1"', "start: old", '"date": old', "'date': duplicate", "end: old",
    "event-title: old", "attendees:", "  - name: Old", "    email: old@example.com", "# my comment",
    "attendee-emails: [old@example.com]", "custom:", "  end: keep", "  names:", "    - Mine", "constructor: keep", "---", "", "old"].join("\n");
  const result = noteContent(before, own, "new");
  assert.doesNotMatch(result, /^(start|end|event-title):|old@example.com|name: Old/m);
  assert.equal(result.match(/^date:/gm)?.length, 1);
  assert.ok(result.includes("# my comment\n"));
  assert.ok(result.includes("custom:\n  end: keep\n  names:\n    - Mine\nconstructor: keep\n"));
  assert.equal(noteContent(result, own, "new"), result);
});

test("re-import keeps every property the person added, in place, and replaces only Yogurt's", () => {
  const before = [
    "---",
    "tags:",
    "  - work",
    "  - q4",
    "attendees:",
    "  - Old Name",
    "status: done # my own comment",
    "yogurt-id: m-1",
    "related: \"[[Roadmap]]\"",
    "date: 2026-01-01",
    "nested:",
    "  key: value",
    "folders: []",
    "---",
    "",
    "Old body the person may have edited.",
  ].join("\n");
  const after = noteContent(before, own, "# New body\n");
  assert.equal(
    after,
    [
      "---",
      "tags:",
      "  - work",
      "  - q4",
      "attendees:",
      "  - Priya Nair",
      "  - Dana Lund",
      "status: done # my own comment",
      "yogurt-id: m-1",
      "related: \"[[Roadmap]]\"",
      "date: 2026-11-03T15:00",
      "nested:",
      "  key: value",
      "folders:",
      "  - Planning",
      "attendee-emails: []",
      "---",
      "",
      "# New body",
      "",
    ].join("\n"),
  );
});

test("a property of Yogurt's that the person deleted comes back at the end", () => {
  const before = "---\ncssclasses: wide\nyogurt-id: m-1\n---\n\nbody";
  assert.equal(
    noteContent(before, own, "body"),
    "---\ncssclasses: wide\nyogurt-id: m-1\ndate: 2026-11-03T15:00\nattendees:\n  - Priya Nair\n  - Dana Lund\nattendee-emails: []\nfolders:\n  - Planning\n---\n\nbody",
  );
});

test("unchanged in, the very same text out, so nothing needs writing", () => {
  const first = noteContent(undefined, own, noteBody(exported, false));
  const withMine = first.replace("---\n\n", "rating: 5\n---\n\n");
  assert.equal(noteContent(first, own, noteBody(exported, false)), first);
  assert.equal(noteContent(withMine, own, noteBody(exported, false)), withMine);
});

test("Windows line endings in the person's note don't break the properties", () => {
  const before = "---\r\nmood: good\r\nyogurt-id: m-1\r\n---\r\n\r\nold";
  assert.match(noteContent(before, own, "new"), /^---\nmood: good\nyogurt-id: m-1\ndate: /);
});

test("the transcript stays only when asked for", () => {
  assert.equal(noteBody(exported, true), exported.replace("# Budget review: Q3/Q4\n\n", ""));
  assert.equal(noteBody(exported, false), "November 3, 2026 at 3:00 PM\n\n## Decisions\n\n- Launch moves to March.\n");
  // a meeting with nothing said has no transcript heading to cut
  const quiet = "# Quiet\n\nNovember 3, 2026\n\n## Notes\n\nNothing said.\n";
  assert.equal(noteBody(quiet, false), "November 3, 2026\n\n## Notes\n\nNothing said.\n");
});

test("no title heading in the note: Obsidian already shows the file name as its title", () => {
  assert.doesNotMatch(noteBody(exported, false), /^# /);
  // a heading further down is the meeting's own and stays
  assert.equal(noteBody("Notes\n\n# Mine\n", false), "Notes\n\n# Mine\n");
});

test("file names: title and date, nothing a file system or a link can't hold", () => {
  assert.equal(noteName(meeting.title, meeting.start), "Budget review Q3 Q4 2026-11-03");
  assert.equal(noteName("  ..[Draft] #1 | notes?  ", meeting.start), "Draft 1 notes 2026-11-03");
  assert.equal(noteName("", meeting.start), "Meeting 2026-11-03");
  assert.equal(noteName("x".repeat(300), meeting.start), `${"x".repeat(80)} 2026-11-03`);
});

test("two meetings with the same name and day get their own notes", () => {
  const taken = new Set(["yogurt/weekly sync 2026-11-10.md"]);
  assert.equal(freePath("Yogurt", "Weekly sync 2026-11-10", taken), "Yogurt/Weekly sync 2026-11-10 (2).md");
  taken.add("yogurt/weekly sync 2026-11-10 (2).md");
  assert.equal(freePath("Yogurt", "Weekly sync 2026-11-10", taken), "Yogurt/Weekly sync 2026-11-10 (3).md");
  assert.equal(freePath("", "Solo 2026-11-10", taken), "Solo 2026-11-10.md");
});

test("a note's yogurt-id, read from its text, wherever it is in the front matter", () => {
  assert.equal(yogurtIdOf("---\ntags:\n  - a\nyogurt-id: m-1\n---\n\nbody"), "m-1");
  assert.equal(yogurtIdOf("---\r\n\"yogurt-id\": \"m-2\"\r\n---\r\n"), "m-2");
  assert.equal(yogurtIdOf("---\nyogurt-id: 'm-3' # mine\n---\n"), "m-3");
  assert.equal(yogurtIdOf("---\ntitle: x\n---\n\nyogurt-id: m-4\n"), undefined);
  assert.equal(yogurtIdOf("no front matter"), undefined);
});
