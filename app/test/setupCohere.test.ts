import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { validateCatalog, type Catalog } from '@yogurt/picker'
import bundled from '../../catalog/catalog.json'
import licenses from '../../catalog/licenses.json'
import { SetupController, type SetupDeps } from '../src/main/setup'
import { fakeDownloadDeps } from '../src/main/fake'
import type { DownloadDeps } from '../src/main/downloader'

const catalog = bundled as unknown as Catalog
const file = (url: string) => decodeURIComponent(new URL(url).pathname.split('/').pop()!)
const COHERE = file(catalog.cohere!.url)

function recorder(o: { hold?: (name: string) => boolean } = {}) {
  const asked: string[] = []
  const released: (() => void)[] = []
  const inner = fakeDownloadDeps({ stepMs: 0 })
  const download: DownloadDeps['download'] = async (url, dir, name, onProgress, signal) => {
    asked.push(file(url))
    if (o.hold?.(file(url))) await new Promise<void>((r) => released.push(r))
    return inner.download(url, dir, name, onProgress, signal)
  }
  return { asked, release: () => released.splice(0).forEach((r) => r()), deps: { ...inner, download } as DownloadDeps }
}

function setup(over: Partial<SetupDeps> = {}, rec = recorder()) {
  const root = over.modelsDir ?? mkdtempSync(join(tmpdir(), 'yogurt-setup-co-'))
  const c = new SetupController({
    getHardware: async () => ({ os: 'darwin', arch: 'arm64', cpuModel: 'Apple M1 Max', totalRamGB: 32, freeDiskGB: 500, gpu: { kind: 'unified', name: 'Apple M1 Max', vramGB: 24 } }),
    getCatalog: async () => catalog, modelsDir: root, download: rec.deps, sha256Override: 'FAKE', retryDelaysMs: [0, 0],
    parakeet: { off: () => null, wantsWhisper: () => false, quietPollMs: 1 }, ...over,
  })
  return { c, root, rec }
}

describe('Cohere Transcribe 2 Nano in the catalog', () => {
  it('is the Q8_0 GGUF, pinned to a revision with its checksum, size, licence and credit', () => {
    const co = catalog.cohere!
    expect(co.url).toBe('https://huggingface.co/handy-computer/cohere-transcribe-2.0-nano-gguf/resolve/e964315c3683c5c767418452ccce0819f455ac11/cohere-transcribe-2.0-nano-Q8_0.gguf')
    expect(co.sha256).toBe('2afb16bce03e75f2c25aefc3dbc0eaba8734a98a6ddb3bba50147d6b6fcbcd89')
    expect(co.bytes).toBe(527797280)
    expect(co.license).toBe('Apache-2.0')
    expect(co.attribution).toContain('Cohere')
    expect(validateCatalog(bundled, licenses).ok).toBe(true)
    expect(validateCatalog(bundled, licenses.filter((l) => l !== 'Apache-2.0')).ok).toBe(false)
  })
})

describe('Cohere arrives on first need', () => {
  it('is not downloaded while nobody needs it', async () => {
    const { c, rec } = setup()
    await c.start(); await c.idle()
    expect(c.state.phase).toBe('ready')
    expect(rec.asked).not.toContain(COHERE)
    expect(c.installed()!.cohere).toBeUndefined()
  })
  it('comes in the background, once, the first time a meeting needs it, and says so', async () => {
    const { c, rec } = setup()
    const landed: number[] = []
    c.onCohere(() => landed.push(1))
    await c.start(); await c.idle()
    c.wantCohere()
    c.wantCohere()
    await c.idle()
    expect(rec.asked.filter((n) => n === COHERE)).toHaveLength(1)
    expect(c.installed()!.cohere).toContain(COHERE)
    expect(landed).toEqual([1])
  })
  it('wanted during setup (the computer\'s language is one Cohere reads): ready does not wait for it', async () => {
    const rec = recorder({ hold: (n) => n === COHERE })
    const { c } = setup({ cohereWanted: () => true }, rec)
    await c.start()
    expect(c.state.phase).toBe('ready')
    expect(c.installed()!.cohere).toBeUndefined()
    await vi.waitFor(() => expect(rec.asked).toContain(COHERE))
    rec.release()
    await c.idle()
    expect(c.installed()!.cohere).toContain(COHERE)
  })
  it('the next start finds it in place and downloads nothing', async () => {
    const first = setup()
    await first.c.start(); await first.c.idle()
    first.c.wantCohere(); await first.c.idle()
    const again = setup({ modelsDir: first.root })
    await again.c.start(); await again.c.idle()
    expect(again.rec.asked).not.toContain(COHERE)
    expect(again.c.installed()!.cohere).toContain(COHERE)
  })
})
