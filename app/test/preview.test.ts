import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'

// Mocks only: a real global shortcut is never registered here
const register = vi.hoisted(() => vi.fn(() => true))
vi.mock('electron', () => ({ default: {}, globalShortcut: { register } }))

const dirs: string[] = []
afterEach(() => {
  vi.unstubAllEnvs(); vi.useRealTimers(); vi.resetModules(); vi.clearAllMocks()
  dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true }))
})

it('a launch without either flag is left as it is', async () => {
  const { preview } = await import('../src/main/preview')
  const env = { YOGURT_MODELS_DIR: '/models' }
  expect(preview(['yogurt', '--hidden'], env)).toBeUndefined()
  expect(env).toEqual({ YOGURT_MODELS_DIR: '/models' })
})

it('--preview is test mode in a new profile of its own, with a pretend update and nothing left to ask', async () => {
  const { preview } = await import('../src/main/preview')
  const env: NodeJS.ProcessEnv = { YOGURT_MODELS_DIR: '/models', YOGURT_USER_DATA: '/the/profile/in/use' }
  const profile = preview(['yogurt', '--preview'], env)!
  dirs.push(profile)
  expect(existsSync(profile)).toBe(true)
  expect(profile).not.toBe('/the/profile/in/use')
  expect(env).toMatchObject({ YOGURT_FAKE: '1', YOGURT_PREVIEW: '1', YOGURT_USER_DATA: profile })
  expect(env.YOGURT_FAKE_UPDATE).toBe('999.0.0')
  // the first run is asked only when test mode is told how the permissions stand, and they stay on
  expect(env.YOGURT_FAKE_PERMISSIONS).toBeUndefined()
  expect((await import('../src/main/fake')).fakeAccess).toMatchObject({ mic: 'granted', accessibility: 'granted' })
  // stand-in model files never go into a real models folder
  expect(env.YOGURT_MODELS_DIR).toBeUndefined()
})

it('--preview keeps the fake update version supplied at launch', async () => {
  const { preview } = await import('../src/main/preview')
  const env = { YOGURT_FAKE_UPDATE: '999.1.0' }
  dirs.push(preview(['yogurt', '--preview'], env)!)
  expect(env.YOGURT_FAKE_UPDATE).toBe('999.1.0')
})

it('--first-run-preview has no update and every permission still to ask, though test mode had loaded with them on', async () => {
  const { fakeAccess, fakeHelper } = await import('../src/main/fake')
  const { preview } = await import('../src/main/preview')
  expect(fakeAccess).toEqual({ mic: 'granted', systemAudio: 'granted', notifications: 'granted', accessibility: 'granted' })
  const env: NodeJS.ProcessEnv = { YOGURT_USER_DATA: '/the/profile/in/use', YOGURT_FAKE_UPDATE: '999.1.0' }
  const profile = preview(['yogurt', '--first-run-preview'], env)!
  dirs.push(profile)
  expect(profile).not.toBe('/the/profile/in/use')
  expect(env).toMatchObject({ YOGURT_FAKE: '1', YOGURT_PREVIEW: '1', YOGURT_USER_DATA: profile, YOGURT_FAKE_PERMISSIONS: 'unknown' })
  expect(env.YOGURT_FAKE_UPDATE).toBeUndefined()
  expect(fakeAccess).toEqual({ mic: 'unknown', systemAudio: 'unknown', notifications: 'unknown', accessibility: 'unknown' })
  expect(await fakeHelper(['calendar-status'])).toEqual({ status: 'notDetermined' })
})

it('pnpm preview is pnpm dev with the flag', () => {
  const { scripts } = JSON.parse(readFileSync(join(import.meta.dirname, '../package.json'), 'utf8'))
  expect(scripts.preview).toBe(`${scripts.dev} --preview`)
})

it('a preview takes no keys from other apps, and says the shortcut is set', async () => {
  const { registerShortcut } = await import('../src/main/systemShortcut')
  expect(registerShortcut('Alt+K', () => {})).toBe(true)
  expect(register).toHaveBeenCalledTimes(1)
  vi.stubEnv('YOGURT_PREVIEW', '1')
  expect(registerShortcut('Alt+J', () => {})).toBe(true)
  expect(register).toHaveBeenCalledTimes(1)
})

it('a preview opens on a library: finished meetings, and one that just ended with its summary still to write', async () => {
  const { openStore } = await import('../src/main/store')
  const { previewMeetings } = await import('../src/main/fake')
  const dir = mkdtempSync(join(tmpdir(), 'yogurt-preview-test-')); dirs.push(dir)
  const store = openStore(join(dir, 'yogurt.db'))
  try {
    const before = Date.now()
    previewMeetings(store)
    const all = store.meetings({ limit: 100 })
    expect(all.length).toBeGreaterThan(20)
    // newest first: the one that just ended. Yogurt writes its summary as it opens (Summarizing), and Resume shows for ten minutes after its end
    const [recent, ...rest] = all
    expect(store.unenhancedMeetings().map((m) => m.id)).toEqual([recent.id])
    expect(recent.endedAt! + 10 * 60_000).toBeGreaterThan(before + 5 * 60_000)
    expect(recent.endedAt!).toBeLessThanOrEqual(Date.now())
    expect(store.segments(recent.id).length).toBeGreaterThan(0)
    // the rest are finished, each with a summary and its short line in the list, and nothing a script could run
    for (const m of rest) {
      expect(m.state).toBe('done')
      expect(store.notes(m.id).enhanced).toMatch(/^## /)
      expect(store.notes(m.id).mine).toBe('')
      expect(store.gist(m.id)).toMatch(/\w/)
    }
  } finally { store.close() }
})

it('System Settings in test mode: what Yogurt opened there turns on by itself only when the run says so', async () => {
  vi.useFakeTimers()
  vi.stubEnv('YOGURT_FAKE_PERMISSIONS', 'unknown')
  const { fakeAccess, fakeSettingsOpened } = await import('../src/main/fake')
  const { SETTINGS_URL } = await import('../src/main/permissions')
  fakeSettingsOpened(SETTINGS_URL.accessibility)
  vi.runAllTimers()
  expect(fakeAccess.accessibility).toBe('unknown')
  vi.stubEnv('YOGURT_FAKE_SETTINGS_MS', '2000')
  fakeSettingsOpened(SETTINGS_URL.accessibility)
  expect(fakeAccess.accessibility).toBe('unknown')
  vi.runAllTimers()
  expect(fakeAccess).toMatchObject({ accessibility: 'granted', mic: 'unknown' })
})
