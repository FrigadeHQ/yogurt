import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fakeAccess, setFakeCalendar } from './fake'

/**
 * --preview (pnpm preview): Yogurt with a made-up library. A pretend update becomes ready two seconds
 * after the window first appears. Restarting takes another two seconds, then hides and reopens the
 * window on the pretend new version without quitting this process or offering the update again.
 * Cmd/Ctrl+Shift+D toggles the dictation reminder in this window.
 * Cmd/Ctrl+Shift+M starts or ends a simulated Zoom call.
 * It is test mode in a profile of its own: stand-ins for the microphone,
 * the models and the calendar, no link opened, and nothing taken that the two would share (isPreview in paths.ts).
 * The profile is a new folder in the temporary folder, removed once the run is over.
 *
 * --first-run-preview shows what a new person sees: an empty library and no update. The Mac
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
    delete env.YOGURT_FAKE_UPDATE
    Object.assign(env, { YOGURT_FAKE_PERMISSIONS: 'unknown', YOGURT_FAKE_SETTINGS_MS: '2000', YOGURT_FAKE_STEP_MS: '700' })
    for (const kind of Object.keys(fakeAccess) as (keyof typeof fakeAccess)[]) fakeAccess[kind] = 'unknown'
    setFakeCalendar({ status: 'notDetermined' })
  } else env.YOGURT_FAKE_UPDATE ??= '999.0.0'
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
