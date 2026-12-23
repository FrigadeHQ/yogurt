import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { openStore, type Store } from '../src/main/store'
import { companyLogos } from '../src/main/companyLogos'
import { iconType, safeDomain, publicAddress, siteIcon } from '../src/main/siteIcon'
import { CompanyAvatar } from '../src/renderer/src/components/DirectoryAvatar'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement } from 'react'

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const bytes = Buffer.from(png, 'base64')
const uri = 'data:image/png;base64,' + png
let store: Store, id: string
beforeEach(() => {
  store = openStore(':memory:')
  id = store.directory.createCompany('Cedar')
  store.directory.addDomain(id, 'cedar.example')
})
afterEach(() => { store.close(); vi.useRealTimers() })

it('shows only PNG data, otherwise keeping the original initial and shape', () => {
  const render = (picture: string | null) => renderToStaticMarkup(createElement(CompanyAvatar, { company: { name: 'Cedar', picture } }))
  expect(render(uri)).toContain('src="' + uri + '"')
  expect(render(uri)).toContain('alt=""')
  for (const picture of [null, '', 'https://other.example/x', 'data:image/svg+xml;base64,AAA']) {
    expect(render(picture)).toContain('>C</span>')
    expect(render(picture)).not.toContain('<img')
  }
})

it('skips malformed, personal and local domains and refuses non-public IP addresses', () => {
  for (const name of ['sub.gmail.com', 'outlook.com', 'invalid', 'localhost', 'host.local', 'host.internal', '127.0.0.1', 'a.b:123', 'a.b@host.com', 'a.com/']) expect(safeDomain(name)).toBe(false)
  expect(safeDomain('cedar.example')).toBe(true)
  for (const address of ['0.0.0.0','10.0.0.1','172.16.0.1','192.168.1.1','127.0.0.1','100.64.0.1','169.254.169.254','192.0.2.3','198.18.0.1','224.0.0.1','255.255.255.255','::1','::ffff:127.0.0.1','invalid']) expect(publicAddress(address)).toBe(false)
  expect(publicAddress('93.184.216.34')).toBe(true)
})

it('sniffs the bytes, rejecting SVG, oversized images and unreasonable dimensions before decoding', () => {
  expect(iconType(bytes)).toBe('image/png')
  for (const invalid of [Buffer.from('<svg/>'), Buffer.from('not an icon'), Buffer.concat([bytes, Buffer.alloc(256 * 1024)])]) expect(iconType(invalid)).toBeNull()
  const huge = Buffer.from(bytes); huge.writeUInt32BE(65535, 16)
  expect(iconType(huge)).toBeNull()
})

it('does not contact personal or private hosts and pins the approved address to the request', async () => {
  const resolve = vi.fn(async () => ['127.0.0.1'])
  const get = vi.fn(async () => bytes)
  const signal = new AbortController().signal
  expect(await siteIcon('gmail.com', signal, { resolve, get })).toBeNull()
  expect(resolve).not.toHaveBeenCalled()
  expect(await siteIcon('cedar.example', signal, { resolve, get })).toBeNull()
  expect(get).not.toHaveBeenCalled()
  resolve.mockResolvedValue(['93.184.216.34'])
  expect(await siteIcon('cedar.example', signal, { resolve, get })).toEqual(bytes)
  expect(get).toHaveBeenCalledWith('cedar.example', '93.184.216.34', '/favicon.ico', expect.any(AbortSignal))
})

it('stays off by default, caches successes for 30 days, and evicts automatic icons on opt-out', async () => {
  vi.useFakeTimers()
  const fetch = vi.fn(async () => bytes), changed = vi.fn()
  const logos = companyLogos(store.db, changed, fetch, async () => uri)
  await logos.refresh()
  expect(fetch).not.toHaveBeenCalled()
  await logos.enable(true)
  expect(changed).toHaveBeenCalledWith(id, uri)
  expect(logos.list(store.directory.companies())[0].picture).toBe(uri)
  vi.setSystemTime(Date.now() + 29 * 86400000)
  await logos.refresh()
  expect(fetch).toHaveBeenCalledTimes(1)
  vi.setSystemTime(Date.now() + 2 * 86400000)
  await logos.refresh()
  expect(fetch).toHaveBeenCalledTimes(2)
  await logos.enable(false)
  expect(logos.list(store.directory.companies())[0].picture).toBeNull()
  await logos.enable(true)
  expect(fetch).toHaveBeenCalledTimes(3)
})

it('does not overwrite a custom logo or a deliberate clear, even if a download arrives late', async () => {
  const fetch = vi.fn(async () => { store.directory.setCompanyLogo(id, null); return bytes })
  const changed = vi.fn(), logos = companyLogos(store.db, changed, fetch, async () => uri)
  await logos.enable(true)
  expect(changed).not.toHaveBeenCalled()
  expect(logos.list(store.directory.companies())[0].picture).toBeNull()
  await logos.refresh()
  expect(fetch).toHaveBeenCalledTimes(1)
  store.directory.setCompanyLogo(id, uri)
  await logos.enable(false)
  expect(logos.list(store.directory.companies())[0].picture).toBe(uri)
})

it('cancels work on opt-out and never attaches a result to a removed domain', async () => {
  for (const optOut of [true, false]) {
    const changed = vi.fn()
    const logos = companyLogos(store.db, changed, async (_domain, signal) => {
      if (optOut) { void logos.enable(false); expect(signal.aborted).toBe(true) }
      else store.directory.removeDomain(id, 'cedar.example')
      return bytes
    }, async () => uri)
    await logos.enable(true)
    expect(changed).not.toHaveBeenCalled()
    expect(logos.list(store.directory.companies())[0].picture).toBeNull()
  }
})

it('keeps a cached logo across restarts but drops it if the domain is removed or reassigned', async () => {
  const fetch = vi.fn(async () => bytes)
  const first = companyLogos(store.db, vi.fn(), fetch, async () => uri)
  await first.enable(true)
  first.stop()
  const next = companyLogos(store.db, vi.fn(), fetch, async () => uri)
  await next.enable(true)
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(next.list(store.directory.companies())[0].picture).toBe(uri)
  store.directory.removeDomain(id, 'cedar.example')
  const other = store.directory.createCompany('Fern')
  store.directory.addDomain(other, 'cedar.example')
  expect(next.list(store.directory.companies()).every(c => c.picture === null)).toBe(true)
})

it('keeps the last good logo if a monthly refresh fails, with no repeated requests on reload', async () => {
  vi.useFakeTimers()
  const fetch = vi.fn(async (): Promise<Buffer | null> => bytes)
  const logos = companyLogos(store.db, vi.fn(), fetch, async () => uri)
  await logos.enable(true)
  vi.setSystemTime(Date.now() + 31 * 86400000)
  fetch.mockResolvedValue(null)
  await logos.refresh()
  await logos.refresh()
  expect(fetch).toHaveBeenCalledTimes(2)
  expect(logos.list(store.directory.companies())[0].picture).toBe(uri)
})

it.each(['download', 'decode'])('finishes even if a %s never settles, and retries just missing logos', async phase => {
  vi.useFakeTimers()
  const other = store.directory.createCompany('Birch')
  store.directory.addDomain(other, 'birch.example')
  const stuck = new Promise<never>(() => {})
  const fetch = vi.fn(async (): Promise<Buffer | null> => bytes)
  const decode = vi.fn(async (): Promise<string | null> => uri)
  if (phase === 'download') fetch.mockReturnValueOnce(stuck)
  else decode.mockReturnValueOnce(stuck)
  const logos = companyLogos(store.db, vi.fn(), fetch, decode)
  let done = false
  const pending = logos.enable(true).then(() => { done = true })
  await vi.advanceTimersByTimeAsync(30000)
  expect(done).toBe(true)
  await pending
  expect(logos.status()).toMatchObject({ checked: 2, total: 2, found: 1 })
  await logos.retry()
  expect(fetch).toHaveBeenCalledTimes(3)
  expect(logos.status()).toMatchObject({ checked: 2, total: 2, found: 2 })
  store.directory.setCompanyLogo(other, null)
  store.directory.setCompanyLogo(id, uri)
  await logos.retry()
  expect(fetch).toHaveBeenCalledTimes(3)
  expect(logos.status().total).toBe(0)
})

it('adds new domains to an active pass without duplicating requests or overwriting a manual upload', async () => {
  let resolve!: (value: Buffer) => void
  const first = new Promise<Buffer>(done => { resolve = done })
  const fetch = vi.fn(async (domain: string) => domain === 'cedar.example' ? first : bytes)
  const changed = vi.fn(), logos = companyLogos(store.db, changed, fetch, async () => uri)
  const started = logos.enable(true)
  const other = store.directory.createCompany('Fir')
  store.directory.addDomain(other, 'fir.example')
  const next = logos.refresh()
  store.directory.setCompanyLogo(id, uri)
  resolve(bytes)
  await Promise.all([started, next])
  expect(fetch.mock.calls.map(([domain]) => domain)).toEqual(['cedar.example', 'fir.example'])
  expect(changed).toHaveBeenCalledExactlyOnceWith(other, uri)
})

it('resumes a partly checked directory, serves new domains next and never exceeds two downloads', async () => {
  const d = store.directory
  for (let i = 1; i < 397; i++) d.addDomain(d.createCompany('Company ' + i), 'company' + i + '.example')
  store.db.exec('INSERT INTO company_logo_cache(domain, checked_at) SELECT domain, unixepoch() * 1000 FROM company_domains ORDER BY rowid LIMIT 7')
  let active = 0, peak = 0
  const calls: string[] = []
  const logos = companyLogos(store.db, vi.fn(), async domain => {
    calls.push(domain)
    peak = Math.max(peak, ++active)
    await Promise.resolve()
    active--
    return bytes
  }, async () => uri)
  const initial = logos.enable(true)
  expect(logos.status()).toMatchObject({ total: 397, checked: 7, found: 0 })
  d.addDomain(d.createCompany('New'), 'new.example')
  await Promise.all([initial, logos.refresh(), logos.refresh()])
  expect(peak).toBe(2)
  expect(calls[2]).toBe('new.example')
  expect(new Set(calls).size).toBe(391)
  expect(calls).toHaveLength(391)
  expect(logos.status()).toMatchObject({ total: 398, checked: 398, found: 391, active: [] })
  await logos.retry()
  expect(calls).toHaveLength(398)
  expect(logos.status()).toMatchObject({ total: 398, checked: 398, found: 398, missing: [] })
})

it('cannot refill a removal made during website image conversion, even at the next monthly check', async () => {
  vi.useFakeTimers()
  const changed = vi.fn(), fetch = vi.fn(async () => bytes)
  const logos = companyLogos(store.db, changed, fetch, async () => {
    store.directory.setCompanyLogo(id, null)
    return uri
  })
  await logos.enable(true)
  vi.setSystemTime(Date.now() + 31 * 86400000)
  await logos.refresh()
  await logos.retry()
  expect(changed).not.toHaveBeenCalled()
  expect(fetch).toHaveBeenCalledOnce()
  expect(logos.list(store.directory.companies())[0].picture).toBeNull()
})

it('only sends local company names and logo previews when the results popover requests them', async () => {
  const fetch = vi.fn(async () => bytes)
  const logos = companyLogos(store.db, vi.fn(), fetch, async () => uri)
  await logos.enable(true)
  expect(logos.status().companies).toBeUndefined()
  expect(logos.status(true).companies?.['cedar.example']).toEqual({ name: 'Cedar', picture: uri })
  expect(fetch).toHaveBeenCalledOnce()
})
