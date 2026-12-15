import { useEffect, useId, useRef, useState } from 'react'
import { GRANOLA_CSV_BYTES, type GranolaMethod, type GranolaStatus } from '../../../shared/granola'
import { language, t } from '../../../shared/i18n'
import { SettingsInfo } from './SettingsKit'

export function ImportSettings() {
  return <section data-testid="import-settings" aria-labelledby="granola-heading">
    <h3 id="granola-heading" className="settings-section-heading" data-settings-keywords={['Granola', t('Import'), t('Account'), 'CSV', t('API key')].join(' ')}>Granola</h3>
    <GranolaMethods />
  </section>
}

export function useGranolaImport() {
  const file = useRef<HTMLInputElement>(null)
  const [status, setStatus] = useState<GranolaStatus>()
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [pending, setPending] = useState(false)
  const [key, setKey] = useState('')
  useEffect(() => {
    let sequence = 0
    const refresh = () => {
      const token = ++sequence
      void window.yogurt.granola.status().then(s => { if (token === sequence) setStatus(s) }, () => { if (token === sequence) setError(t("Couldn't load this content.")) })
    }
    refresh()
    const off = window.yogurt.granola.onChange(refresh)
    return () => { sequence++; off() }
  }, [attempt])
  const busy = pending || !status || status.phase !== 'idle'
  const act = async (fn: () => Promise<void>) => {
    if (busy) return
    setPending(true); setError('')
    try { await fn() } catch { setError(t("The import didn't finish.")) }
    finally { setPending(false) }
  }
  const pick = (files: FileList | null) => {
    if (!files?.length || busy) return
    const chosen = files[0]
    if (files.length !== 1 || !/\.csv$/i.test(chosen.name) || chosen.size > GRANOLA_CSV_BYTES) { setError(t('Choose a CSV file under 128 MB.')); return }
    void act(async () => { await window.yogurt.granola.importCsv(await chosen.text()) })
  }
  const input = <input ref={file} type="file" accept=".csv,text/csv" hidden onChange={e => { pick(e.target.files); e.target.value = '' }} />
  const find = () => act(async () => {
    const value = key.trim()
    setKey('')
    await window.yogurt.granola.list(value || undefined)
  })
  return { status, error, retryStatus: () => { setError(''); setAttempt(n => n + 1) }, clearError: () => setError(''), busy, act, pick, input, choose: () => file.current?.click(), key, setKey, find }
}

export function quotaMessage(until: number) {
  const time = new Intl.DateTimeFormat(language(), { timeStyle: 'short' }).format(until)
  return t("Granola paused the import. Yogurt will try again at {time}.", { time })
}

export function GranolaMethodPicker({ method, onChange, disabled = false }: { method: GranolaMethod; onChange(method: GranolaMethod): void; disabled?: boolean }) {
  const name = useId()
  return <fieldset className="granola-picker" disabled={disabled}><legend className="sr-only">{t('Import')}</legend>
    {(['connect', 'csv', 'key'] as const).map(id => <label key={id}>
      <input type="radio" className="sr-only" name={name} checked={id === method} onChange={() => onChange(id)} />
      {id === 'connect' ? t('Connect') : id === 'csv' ? 'CSV' : t('API key')}
    </label>)}
  </fieldset>
}

export function GranolaFeedback({ status, error }: { status?: GranolaStatus; error: string }) {
  const result = status?.result
  const active = !!status && status.phase !== 'idle'
  const progress = result ? result.added + result.skipped + result.failures.length : 0
  return <div className="granola-result">
    <div role="status">
      {status?.phase === 'connecting' && <p>{t("Finish signing in to Granola in your browser.")}</p>}
      {(status?.phase === 'finding' || status?.phase === 'listing') && <p>{t('Searching your meetings…')}</p>}
      {status?.phase === 'waiting' && <p>{t('Import paused')}</p>}
      {status?.phase === 'importing' && <p>{t('Importing…')}</p>}
      {status?.stopped && !active && <p>{t('Import cancelled.')}</p>}
      {status?.cancelled && <p>{t('Sign-in cancelled.')}</p>}
      {result && <p className="granola-count">{active
        ? t('{current} of {count}', { current: progress, count: result.total })
        : t('Added {count} meetings', { count: result.added })}</p>}
      {result && !active && !!result.skipped && <p>{t('{count} were already here.', { count: result.skipped })}</p>}
    </div>
    {active && result && result.total > 0 && <div className="ob-progress-track" role="progressbar" aria-label={t('Import notes')} aria-valuemin={0} aria-valuemax={result.total} aria-valuenow={progress}>
      <div className="ob-progress-fill" style={{ transform: `scaleX(${progress / result.total})` }} />
    </div>}
    {status?.retryAt && <p className="settings-status">{quotaMessage(status.retryAt)}</p>}
    {!!result?.failures.length && <details><summary>{t('Failed imports · {n}', { n: result.failures.length })}</summary>
      <ul>{result.failures.map((f, i) => <li key={i}><strong>{f.title}</strong> — {f.reason}</li>)}</ul>
    </details>}
    {(error || status?.error) && <p role="alert">{error || status?.error}</p>}
  </div>
}

function GranolaMethods() {
  const { status, error, retryStatus, clearError, busy, act, pick, input, choose, key, setKey, find } = useGranolaImport()
  const [drag, setDrag] = useState(false)
  const [owner, setOwner] = useState<GranolaMethod>('connect')
  const active = !!status && status.phase !== 'idle'
  const found = status?.available
  const start = (method: GranolaMethod) => {
    setOwner(method); clearError()
    if (!status) retryStatus()
    else if (method === 'csv') choose()
    else if (method === 'key') { if (found) void act(() => window.yogurt.granola.importApi()); else void find() }
    else void act(() => status.connected ? window.yogurt.granola.importConnected() : window.yogurt.granola.connect(true))
  }
  return <div className="settings-group settings-import">
    {input}
    {(['connect', 'csv', 'key'] as const).map(method => {
      const matching = status?.source === method
      const running = active && matching
      const problem = owner === method ? error : ''
      return <form key={method} data-testid={`granola-${method}`} className={`settings-row${method === 'csv' ? ' granola-drop' : ''}`} data-drag={method === 'csv' && drag}
        onSubmit={event => { event.preventDefault(); start(method) }}
        onDragOver={method === 'csv' ? event => { event.preventDefault(); event.dataTransfer.dropEffect = busy ? 'none' : 'copy'; setDrag(!busy) } : undefined}
        onDragLeave={method === 'csv' ? event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDrag(false) } : undefined}
        onDrop={method === 'csv' ? event => { event.preventDefault(); setDrag(false); setOwner('csv'); pick(event.dataTransfer.files) } : undefined}>
        <div className="settings-row-copy">
          <span className="settings-label">{method === 'connect' ? t('Account') : method === 'csv' ? t('CSV file') : t('API key')}</span>
          <SettingsInfo>{method === 'connect' ? t('Sign in to Granola and Yogurt brings in your meetings.')
            : method === 'csv' ? t('Works on any Granola plan. In Granola, open Settings → Profile → Generate CSV, then choose the file Granola emails you.')
            : t('For Granola Business and Enterprise. In Granola, open Settings → Connectors → API keys and create a key.')}</SettingsInfo>
          {method === 'connect' && <p className="settings-description">{status ? status.connected ? t('Connected') : t('Not connected') : t('Loading…')}</p>}
        </div>
        <div className="settings-row-actions">
          {method === 'key' && !status?.hasKey && <input data-testid="granola-key-input" aria-label={t('API key')} type="password" className="settings-name-field" value={key} onChange={event => setKey(event.target.value)} autoComplete="off" spellCheck={false} disabled={busy} />}
          {!active && method === 'connect' && status?.connected && <button type="button" className="text-action" disabled={busy} onClick={() => { setOwner(method); void act(() => window.yogurt.granola.disconnect()) }}>{t('Disconnect')}</button>}
          {!active && method === 'key' && status?.hasKey && <button type="button" className="text-action" disabled={busy} aria-label={t('Remove {name}', { name: t('API key') })} onClick={() => { setOwner(method); void act(() => window.yogurt.granola.remove()) }}>{t('Remove')}</button>}
          {running ? <button type="button" className="workspace-button" onClick={() => void (status.phase === 'connecting' ? window.yogurt.granola.cancelConnect() : window.yogurt.granola.cancel())}>{t('Cancel')}</button>
            : <button className={`workspace-button${method === 'connect' ? ' primary' : ''}`} disabled={status ? busy || (method === 'key' && !status.hasKey && !key.trim()) : method !== 'connect' || !error}>
              {!status && error ? t('Try again') : method === 'connect' ? status?.connected ? t('Import notes') : t('Connect') : method === 'csv' ? t('Choose file') : found ? t('Import notes') : t('Find meetings')}
            </button>}
        </div>
        {((matching && (active || status.result || status.error || status.cancelled || status.stopped || status.retryAt)) || problem || (method === 'connect' && status?.notice) || (method === 'key' && found != null)) && <div className="settings-row-feedback">
          <GranolaFeedback status={matching ? status : undefined} error={problem} />
          {method === 'connect' && status?.notice && <p role="status" className="settings-status">{status.notice}</p>}
          {method === 'key' && !active && found != null && !status?.result && <p role="status" className="settings-status">{found ? t('{count} meetings', { count: found }) : t('No meetings found in Granola.')}</p>}
        </div>}
      </form>
    })}
  </div>
}
