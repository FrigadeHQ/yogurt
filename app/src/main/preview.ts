import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fakeAccess, setFakeCalendar } from './fake'

/**
 * --preview (pnpm preview): Yogurt with a made-up library, to look at a change beside the Yogurt that is really in
 * use, without touching anything of theirs. It is test mode in a profile of its own: stand-ins for the microphone,
 * the models and the calendar, no link opened, and nothing taken that the two would share (isPreview in paths.ts).
 * The profile is a new folder in the temporary folder, removed once the run is over.
 *
 * --first-run-preview is the same with the first run still to do, as a new person sees it: an empty library, the Mac
 * asks nothing, System Settings is not opened (what would be turned on there turns on by itself a moment later), and
 * the download is acted out.
 *
 * index.ts imports this first, and everything set here is read later, when it is used. What test mode reads as its
 * own file loads is told to it directly (fake.ts: the permissions): the bundle runs code shared between its entry
 * files first, so that file can load before this one has run.
 */
export function preview(argv: readonly string[], env: NodeJS.ProcessEnv): string | undefined {
  const firstRun = argv.includes('--first-run-preview')
  if (!firstRun && !argv.includes('--preview')) return undefined
  const profile = mkdtempSync(join(tmpdir(), 'yogurt-preview-'))
  // never a real models folder: the acted-out download writes its stand-in files, and they go in the profile
  delete env.YOGURT_MODELS_DIR
  // a summary takes about ten seconds to write, so Summarizing can be looked at
  Object.assign(env, { YOGURT_FAKE: '1', YOGURT_PREVIEW: '1', YOGURT_USER_DATA: profile, YOGURT_FAKE_LLM_MS: '250' })
  if (firstRun) {
    Object.assign(env, { YOGURT_FAKE_PERMISSIONS: 'unknown', YOGURT_FAKE_SETTINGS_MS: '2000', YOGURT_FAKE_STEP_MS: '700' })
    for (const kind of Object.keys(fakeAccess) as (keyof typeof fakeAccess)[]) fakeAccess[kind] = 'unknown'
    setFakeCalendar({ status: 'notDetermined' })
  }
  return profile
}

const profile = preview(process.argv, process.env)
if (profile) {
  process.on('exit', () => rmSync(profile, { recursive: true, force: true }))
  // Chromium writes a little more into the profile after that, on its way down, and Ctrl-C can end a run from source
  // before that line runs at all. So a small shell waits until this process is gone and removes what is left
  if (process.platform !== 'win32') {
    spawn('/bin/sh', ['-c', 'while kill -0 "$0" 2>/dev/null; do sleep 0.2; done; sleep 1; rm -rf "$1"', String(process.pid), profile], { detached: true, stdio: 'ignore' }).unref()
  }
}
