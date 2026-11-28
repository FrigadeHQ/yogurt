import { useEffect, useState, type FormEvent } from 'react'
import type { MeetingWebhookResult, MeetingWebhookState } from '../../../shared/types'
import { t } from '../../../shared/i18n'

const errorMessage = (error: Extract<MeetingWebhookResult, { ok: false }>['error']) =>
  error === 'url' ? t('Use HTTPS, or HTTP on localhost.')
    : error === 'secret' ? t('Enter a signing secret of at least 16 characters.')
      : t("Couldn't save your changes")

export function MeetingWebhookSettings() {
  const [saved, setSaved] = useState<MeetingWebhookState>()
  const [editing, setEditing] = useState(false)
  const [url, setUrl] = useState('')
  const [secret, setSecret] = useState('')
  const [includeTranscript, setIncludeTranscript] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const api = window.yogurt.meetingWebhook
  useEffect(() => {
    let active = true
    void api.get().then(value => { if (active) setSaved(value) }, () => {
      if (active) setError(t('Try again'))
    })
    const off = api.onState(setSaved)
    return () => { active = false; off() }
  }, [api])

  const edit = () => {
    setUrl(saved?.url ?? '')
    setIncludeTranscript(saved?.includeTranscript ?? false)
    setError('')
    setEditing(true)
  }
  const save = async (config: Parameters<typeof api.set>[0]) => {
    setBusy(true)
    setError('')
    try {
      const result = await api.set(config)
      if (result.ok) {
        setSaved(result.state)
        setSecret('')
        setEditing(false)
      } else setError(errorMessage(result.error))
    } catch { setError(errorMessage('save')) }
    finally { setBusy(false) }
  }
  const submit = (e: FormEvent) => {
    e.preventDefault()
    void save({ url, secret, includeTranscript })
  }

  return (
    <>
      <h2 className="settings-section-heading">{t('Meeting webhook')}</h2>
      <div className="settings-group" data-testid="meeting-webhook">
        <div className="settings-row">
          <div className="settings-row-copy">
            <p className="settings-label">{saved?.url ? t('On') : t('Off')}</p>
            <p className="settings-description">{t('Send the meeting title and time when the transcript and summary are ready.')}</p>
          </div>
          {!editing && <button type="button" className="workspace-button settings-action" disabled={!saved || busy} onClick={edit}>
            {saved?.url ? t('Edit') : t('Connect')}
          </button>}
        </div>
        {saved?.retrying && <p className="settings-row settings-description" role="status">{t('Delivery failed. Yogurt will retry.')}</p>}
        {editing && <form className="settings-row flex-col !items-stretch" onSubmit={submit} noValidate>
          <div className="calendar-link-field">
            <label htmlFor="meeting-webhook-url">{t('Webhook URL')}</label>
            <input className="calendar-link-input" id="meeting-webhook-url" type="url" autoComplete="off" spellCheck={false} maxLength={2048}
              value={url} onChange={e => setUrl(e.target.value)} required disabled={busy} />
          </div>
          <div className="calendar-link-field">
            <label htmlFor="meeting-webhook-secret">{t('Signing secret')}</label>
            <input className="calendar-link-input" id="meeting-webhook-secret" type="password" autoComplete="new-password" maxLength={512}
              placeholder={url === saved?.url ? '••••••••' : undefined}
              value={secret} onChange={e => setSecret(e.target.value)} disabled={busy} />
          </div>
          <label className="settings-description flex items-center gap-2">
            <input type="checkbox" checked={includeTranscript} onChange={e => setIncludeTranscript(e.target.checked)} disabled={busy} />
            {t('Include transcript text and speaker names')}
          </label>
          <div className="calendar-link-settings-actions">
            {saved?.url && <button type="button" className="text-action" disabled={busy} onClick={() => void save(null)}>{t('Remove')}</button>}
            <button type="button" className="text-action" disabled={busy} onClick={() => { setSecret(''); setEditing(false); setError('') }}>{t('Cancel')}</button>
            <button type="submit" className="workspace-button primary" disabled={busy || !url.trim()}>{saved?.url ? t('Save') : t('Turn on')}</button>
          </div>
        </form>}
        {error && <p role="alert" className="settings-row settings-description text-danger">{error}</p>}
      </div>
    </>
  )
}
