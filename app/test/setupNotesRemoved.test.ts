import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import type { Catalog, Hardware } from '@yogurt/picker'
import bundled from '../../catalog/catalog.json'
import { SetupController } from '../src/main/setup'
import { fakeDownloadDeps } from '../src/main/fake'
import type { DownloadDeps } from '../src/main/downloader'
import { summaryActivity } from '../src/renderer/src/summaryPresentation'

// The notes model in use was removed in Settings → Models: it isn't downloaded again until asked for there
const catalog = bundled as unknown as Catalog
const m1max: Hardware = { os: 'darwin', arch: 'arm64', cpuModel: 'Apple M1 Max', totalRamGB: 32, freeDiskGB: 500, gpu: { kind: 'unified', name: 'Apple M1 Max', vramGB: 24 } }
const starterUrl = catalog.models.find((m) => m.starter)!.builds[0].url
const roots: string[] = []
afterEach(() => roots.splice(0).forEach((r) => rmSync(r, { recursive: true, force: true })))

function setup(removed: () => boolean, freeDiskGB?: number) {
  const root = mkdtempSync(join(tmpdir(), 'yogurt-removed-'))
  roots.push(root)
  const asked: string[] = [], inner = fakeDownloadDeps({ stepMs: 0, freeDiskGB })
  const download: DownloadDeps['download'] = async (url, dir, file, onProgress, signal) => { asked.push(url); return inner.download(url, dir, file, onProgress, signal) }
  const c = new SetupController({ getHardware: async () => m1max, getCatalog: async () => catalog, modelsDir: root, download: { ...inner, download }, sha256Override: 'FAKE', retryDelaysMs: [0], notesRetryMs: [0], notesRemoved: removed })
  const llm = () => existsSync(join(root, 'llm')) ? readdirSync(join(root, 'llm')).filter(f => !f.startsWith('.')) : []
  return { c, asked, llm, root }
}

it('a start after the notes model was removed downloads speech and search, no notes model, and says so', async () => {
  const { c, asked } = setup(() => true)
  await c.start(); await c.idle()
  expect(c.state.phase).toBe('ready')
  expect(asked).not.toContain(starterUrl)
  expect(asked).toContain(catalog.embedding.url)
  expect(c.notesPath()).toBeUndefined()
  expect(c.state.notesRemoved).toBe(true)
  // a summary asked for meanwhile says there's no model instead of "Preparing…"
  expect(summaryActivity({ status: 'waiting', step: 'loading' }, c.state)).toBe('model-missing')
})

it('can start with enough room for speech and search but not the removed notes model', async () => {
  const { c } = setup(() => true, 13)
  await c.start(); await c.idle()
  expect(c.state.phase).toBe('ready')
  expect(c.installed()?.asr).toBeTruthy()
  expect(c.notesPath()).toBeUndefined()
})

it('removing the model in use stops it coming back; downloading it from Settings brings it back', async () => {
  let removed = false
  const { c, llm, root } = setup(() => removed)
  await c.start(); await c.idle()
  const path = c.notesPath()!
  expect(path).toBeTruthy()
  // Settings → Models deleted its files, then main marks it removed
  for (const f of readdirSync(join(root, 'llm'))) rmSync(join(root, 'llm', f), { force: true })
  removed = true
  c.notesModelRemoved()
  expect(c.notesPath()).toBeUndefined()
  expect(c.state.notesRemoved).toBe(true)
  expect(c.state.notesUpgradeInstalled).toBe(false)
  expect(c.notesMissing().length).toBe(1)
  // "Download" in Not on this Mac: the flag is cleared first, then the model downloads as on a first install
  removed = false
  expect(c.downloadNotes(c.notesMissing()[0].path)).toBe(true)
  expect(c.state.notesRemoved).toBeUndefined()
  await c.idle()
  expect(c.notesPath()).toBeTruthy()
  expect(llm().length).toBeGreaterThan(0)
})

it('removing only the larger model leaves the smaller one in use and offers the larger one again', async () => {
  const { c, root } = setup(() => false)
  await c.start(); await c.idle()
  const { llm: smaller, recommendedLlm: larger } = c.installed()!
  expect(smaller && larger).toBeTruthy()
  expect(c.state.notesUpgradeInstalled).toBe(true)
  // Settings → Models deleted its files, then main forgets it
  for (const f of readdirSync(join(root, 'llm'))) if (join(root, 'llm', f).startsWith(larger!)) rmSync(join(root, 'llm', f), { force: true })
  c.forgetMissingNotes()
  expect(c.notesPath()).toBe(smaller)
  expect(c.state.notesUpgradeInstalled).toBe(false)
  expect(c.notesMissing().map(m => m.path)).toEqual([larger])
  c.downloadUpgrade(); await c.idle()
  expect(c.notesPath()).toBe(larger)
  expect(c.state.notesUpgradeInstalled).toBe(true)
})

it('with the notes model removed nothing is summarized after a call, and the saved choice comes back with it', async () => {
  const { summaryTimingSetting } = await import('../src/main/settings')
  expect(summaryTimingSetting({ summaryTiming: 'after-call', notesModelRemoved: true })).toBe('manual')
  expect(summaryTimingSetting({ summaryTiming: 'after-call' })).toBe('after-call')
})
