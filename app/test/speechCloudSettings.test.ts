import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CloudError, type CloudAdapter, type CloudRequest } from '../src/main/asr/cloud/types'
import { speechCloudInput } from '../src/main/ipcArgs'
import { cloudLanguages, createSpeechCloudSettings, FAKE_ADAPTERS } from '../src/main/speechCloudSettings'
import { loadSettings, updateSettings } from '../src/main/settings'
import { SPEECH_VENDORS, type SpeechVendor } from '../src/shared/speechCloud'

let dir: string, file: string
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'speech-cloud-')); file = join(dir, 'settings.json') })
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const make = (adapter: CloudAdapter = async () => ({ text: '' }), testMs?: number, spoken?: string[]) => createSpeechCloudSettings({
  ...(spoken && { languages: () => spoken }),
  file, seal: (p) => `s:${Buffer.from(p).toString('base64')}`, open: (s) => Buffer.from(s.slice(2), 'base64').toString(),
  fetchFn: vi.fn() as unknown as typeof fetch, testMs, adapters: Object.fromEntries(SPEECH_VENDORS.map((v) => [v, adapter])) as Record<SpeechVendor, CloudAdapter>,
})

describe('cloud transcription settings', () => {
  it('starts on this computer', () => {
    const s = make()
    expect(s.state()).toEqual({ keys: [], recordings: false })
    expect(s.current()).toBeUndefined()
  })
  it('saves a key, sealed, only after the service read a wav with it', async () => {
    const adapter = vi.fn(async (_r: CloudRequest) => ({ text: '' }))
    const s = make(adapter)
    expect(await s.use({ vendor: 'deepgram', key: '  secret-key ' })).toEqual({ ok: true })
    expect(adapter.mock.calls[0][0].wav.toString('ascii', 0, 4)).toBe('RIFF')
    expect(adapter.mock.calls[0][0].key).toBe('secret-key')
    expect(readFileSync(file, 'utf8')).not.toContain('secret-key')
    expect(s.current()).toEqual({ vendor: 'deepgram', key: 'secret-key' })
    expect(s.state()).toEqual({ vendor: 'deepgram', keys: ['deepgram'], recordings: false })
    expect(JSON.stringify(s.state())).not.toContain('secret')
  })
  it.each(['key', 'credit', 'rate', 'unavailable', 'audio'] as const)('saves nothing when the test fails: %s', async (kind) => {
    const s = make(async () => { throw new CloudError(kind, 'no') })
    const r = await s.use({ vendor: 'openai', key: 'k' })
    expect(r.ok).toBe(false)
    expect(!r.ok && r.error).toContain('OpenAI')
    expect(loadSettings(file)).toEqual({})
  })
  it('tests the key with what is spoken', async () => {
    const adapter = vi.fn(async (_r: CloudRequest) => ({ text: '' }))
    expect(await make(adapter, undefined, ['hi', 'en']).use({ vendor: 'deepgram', key: 'k' })).toEqual({ ok: true })
    expect(adapter.mock.calls[0][0].languages).toEqual(['hi', 'en'])
  })
  it('refuses a service that lacks the language, naming both, without sending anything', async () => {
    const adapter = vi.fn(async () => ({ text: '' }))
    const r = await make(adapter, undefined, ['pl', 'en']).use({ vendor: 'assemblyai', key: 'k' })
    expect(!r.ok && r.error).toMatch(/AssemblyAI.*Polish/)
    expect(adapter).not.toHaveBeenCalled()
    expect(loadSettings(file)).toEqual({})
  })
  it('asks for a key when none is typed or saved', async () => {
    const adapter = vi.fn(async () => ({ text: '' }))
    expect((await make(adapter).use({ vendor: 'soniox' })).ok).toBe(false)
    expect(adapter).not.toHaveBeenCalled()
  })
  it('gives up on a test that takes too long', async () => {
    const s = make(({ signal }) => new Promise((_, no) => signal.addEventListener('abort', () => no(signal.reason))), 5)
    expect((await s.use({ vendor: 'soniox', key: 'k' })).ok).toBe(false)
  })
  it('keeps the keys on this computer and uses the saved one again', async () => {
    const s = make()
    await s.use({ vendor: 'assemblyai', key: 'a' })
    await s.use({ vendor: 'elevenlabs', key: 'b' })
    await s.use({})
    expect(s.current()).toBeUndefined()
    expect(s.state().keys).toEqual(['assemblyai', 'elevenlabs'])
    expect(await s.use({ vendor: 'assemblyai' })).toEqual({ ok: true })
    expect(s.current()).toEqual({ vendor: 'assemblyai', key: 'a' })
  })
  it('lets a later choice win over a test still running', async () => {
    let done!: () => void
    const s = make(() => new Promise((ok) => { done = () => ok({ text: '' }) }))
    const slow = s.use({ vendor: 'openai', key: 'k' })
    await s.use({})
    done(); await slow
    expect(s.current()).toBeUndefined()
  })
  it('removes a key, going back to this computer when it was in use', async () => {
    const s = make()
    await s.use({ vendor: 'openai', key: 'a' })
    await s.use({ vendor: 'deepgram', key: 'b' })
    s.removeKey('openai')
    expect(s.current()?.vendor).toBe('deepgram')
    s.removeKey('deepgram')
    expect(s.state()).toEqual({ keys: [], recordings: false })
    expect(loadSettings(file).speechKeys).toBeUndefined()
  })
  it('keeps the recordings choice, off by default', () => {
    const s = make()
    s.setRecordings(true); expect(s.recordings()).toBe(true)
    s.setRecordings(false); expect(loadSettings(file)).toEqual({})
  })
  it('remembers the last trouble with the chosen service until it answers or the key changes', async () => {
    const s = make()
    await s.use({ vendor: 'deepgram', key: 'a' })
    s.problem('deepgram', 'credit')
    expect(s.state().problem).toContain('no credit left')
    s.problem('openai', 'key'); expect(s.state().problem).toBeUndefined()
    s.problem('deepgram', 'key'); s.answered('deepgram'); expect(s.state().problem).toBeUndefined()
    s.problem('deepgram', 'key'); await s.use({ vendor: 'deepgram', key: 'b' }); expect(s.state().problem).toBeUndefined()
  })
  it('treats a key that can no longer be opened as no key, and says so', async () => {
    updateSettings(file, { speechVendor: 'openai', speechKeys: { openai: 'x' } })
    const s = createSpeechCloudSettings({ file, seal: (p) => p, open: () => { throw new Error('keychain') }, fetchFn: fetch })
    expect(s.current()).toBeUndefined()
    expect(s.state().problem).toContain('OpenAI')
  })
  it('has test-mode stand-ins that never fetch', async () => {
    const fetchFn = vi.fn()
    const s = createSpeechCloudSettings({ file, seal: (p) => p, open: (p) => p, fetchFn: fetchFn as unknown as typeof fetch, adapters: FAKE_ADAPTERS })
    expect((await s.use({ vendor: 'openai', key: 'bad' })).ok).toBe(false)
    expect((await s.use({ vendor: 'openai', key: 'good' })).ok).toBe(true)
    expect(fetchFn).not.toHaveBeenCalled()
  })
  it('names the spoken language the way services do', () => {
    expect(cloudLanguages('multi')).toEqual([])
    expect(cloudLanguages('en')).toEqual(['en'])
    expect(cloudLanguages('hi')).toEqual(['hi', 'en'])
    expect(cloudLanguages('no')).toEqual(['no', 'en'])
    expect(cloudLanguages('jw')).toEqual(['jv', 'en'])
  })
  it('checks what a window sends', () => {
    expect(speechCloudInput({})).toEqual({})
    expect(speechCloudInput({ vendor: 'openai', key: 'k', more: 1 })).toEqual({ vendor: 'openai', key: 'k' })
    expect(speechCloudInput({ vendor: 'nobody' })).toBeUndefined()
    expect(speechCloudInput('openai')).toBeUndefined()
  })
})
