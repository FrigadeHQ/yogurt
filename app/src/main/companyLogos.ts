import type { DatabaseSync } from 'node:sqlite'
import { isCompanyLogo, type LogoStatus, type DirectoryCompany } from '../shared/directory'
import { safeDomain } from './siteIcon'

type FetchIcon = (domain: string, signal: AbortSignal) => Promise<Buffer | null>
const month = 30 * 24 * 60 * 60 * 1000

/** A company's first domain is its main one. Cache by domain so edits and merges cannot leave a stale logo. */
export function companyLogos(db: DatabaseSync, changed: (id: string, picture: string) => void, downloadIcon: FetchIcon, encode: (bytes: Buffer) => Promise<string | null>) {
  const eligible = `SELECT c.id, c.name, d.domain FROM companies c JOIN company_domains d ON d.company_id = c.id
    WHERE c.deleted_at IS NULL AND c.merged_into IS NULL AND c.picture IS NULL
      AND d.rowid = (SELECT MIN(rowid) FROM company_domains WHERE company_id = c.id)`
  const due = db.prepare(`SELECT e.* FROM (${eligible}) e LEFT JOIN company_logo_cache l ON l.domain = e.domain
    WHERE l.checked_at IS NULL OR l.checked_at <= ?`)
  const current = db.prepare(`${eligible} AND c.id = ? AND d.domain = ?`)
  const save = db.prepare(`INSERT INTO company_logo_cache(domain, png, checked_at) VALUES (?, ?, ?)
    ON CONFLICT(domain) DO UPDATE SET png = COALESCE(excluded.png, png), checked_at = excluded.checked_at`)
  const cached = db.prepare(`SELECT e.id, l.png FROM (${eligible}) e JOIN company_logo_cache l ON l.domain = e.domain WHERE l.png IS NOT NULL`)
  const progress = db.prepare(`SELECT e.domain, e.name, l.checked_at, l.png IS NOT NULL AS found, CASE WHEN ? THEN l.png END AS picture
    FROM (${eligible}) e LEFT JOIN company_logo_cache l ON l.domain = e.domain`)

  // DNS and image conversion can each stall independently of an HTTPS timeout.
  async function check(id: string, domain: string, signal: AbortSignal) {
    const limit = new AbortController()
    const request = AbortSignal.any([signal, limit.signal])
    const timer = setTimeout(() => limit.abort(), 18000)
    const cancelled = new Promise<null>(resolve => request.addEventListener('abort', () => resolve(null), { once: true }))
    let picture: string | null = null
    try {
      const bytes = await Promise.race([downloadIcon(domain, request), cancelled])
      if (bytes && !request.aborted && current.get(id, domain)) picture = await Promise.race([encode(bytes), cancelled])
    } catch { /* Offline and missing icons keep the previous logo or initial. */ }
    finally { clearTimeout(timer) }
    if (signal.aborted || !current.get(id, domain)) return
    const png = isCompanyLogo(picture) ? picture : null
    save.run(domain, png, Date.now())
    if (png) changed(id, png)
  }

  function start() {
    const controller = new AbortController(), { signal } = controller
    const active = new Map<string, string>()
    let queue = new Map<string, string>()
    const workers = new Set<Promise<void>>()
    async function worker() {
      while (queue.size && !signal.aborted) {
        const [domain, id] = queue.entries().next().value!
        queue.delete(domain)
        if (!current.get(id, domain)) continue
        active.set(domain, id)
        try { await check(id, domain, signal) }
        finally { active.delete(domain) }
      }
    }
    async function refresh() {
      // New companies go next, even during the first pass through a large directory.
      const additions = new Map<string, string>()
      for (const row of due.all(Date.now() - month)) {
        const domain = String(row.domain), id = String(row.id)
        if (safeDomain(domain) && active.get(domain) !== id && queue.get(domain) !== id) additions.set(domain, id)
      }
      if (additions.size) {
        for (const domain of additions.keys()) queue.delete(domain)
        queue = new Map([...additions, ...queue])
      }
      while (queue.size && workers.size < 2) {
        const job = worker().finally(() => workers.delete(job))
        workers.add(job)
      }
      await Promise.all(workers)
      if (queue.size && !signal.aborted) await refresh()
    }
    return { controller, active, refresh }
  }
  let session: ReturnType<typeof start> | undefined
  const refresh = () => session?.refresh() ?? Promise.resolve()
  const stop = () => { session?.controller.abort(); session = undefined }
  return {
    stop, refresh,
    status(details = false): LogoStatus {
      const rows = session ? progress.all(Number(details)).filter(row => safeDomain(String(row.domain))) : []
      const cutoff = Date.now() - month
      const checked = rows.filter(row => Number(row.checked_at) > cutoff)
      const available = rows.filter(row => row.found).map(row => String(row.domain)).sort()
      const missing = checked.filter(row => !row.found).map(row => String(row.domain)).sort()
      const active = rows.map(row => String(row.domain)).filter(domain => session?.active.has(domain))
      const companies = details ? Object.fromEntries(rows.map(row => [String(row.domain),
        { name: String(row.name), picture: isCompanyLogo(row.picture) ? row.picture : null }])) : undefined
      return { total: rows.length, checked: checked.length, found: available.length, active, available, missing, companies }
    },
    retry() {
      if (session) db.exec('DELETE FROM company_logo_cache WHERE png IS NULL')
      return refresh()
    },
    enable(on: boolean) {
      if (!on) {
        stop()
        db.exec('DELETE FROM company_logo_cache')
        return Promise.resolve()
      }
      session ??= start()
      return refresh()
    },
    list(companies: DirectoryCompany[]) {
      if (!session) return companies
      const logos = new Map(cached.all().map(r => [r.id, r.png]))
      return companies.map(c => {
        const picture = logos.get(c.id)
        return isCompanyLogo(picture) ? { ...c, picture } : c
      })
    },
  }
}
