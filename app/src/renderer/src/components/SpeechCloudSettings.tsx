import { useEffect, useId, useState } from 'react'
import { t } from '../../../shared/i18n'
import { SPEECH_VENDORS, SPEECH_VENDOR_NAMES, isSpeechVendor, type SpeechCloudState, type SpeechVendor } from '../../../shared/speechCloud'
import { CircleAlert, Globe, LoaderCircle } from './Icons'
import { LoadingContent } from './LoadingContent'
import { SettingsActions, SettingsInfo, SettingsLabel, SettingsSelect, SettingsStatus } from './SettingsKit'
import { SettingsToggle } from './SettingsToggle'

/**
 * Settings → Models → Transcription. Picking this computer saves at once; a cloud service is saved only once main has
 * tried the key with it.
 */
export function SpeechCloudSettings() {
  const id = useId()
  const [state, setState] = useState<SpeechCloudState>()
  // what the dropdown shows while it differs from what is saved
  const [draft, setDraft] = useState<SpeechVendor | 'local'>()
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const refresh = () => window.yogurt.speechCloud.state().then(setState, () => {})
  useEffect(() => {
    void refresh()
    // trouble comes and goes while a meeting is transcribed
    const timer = setInterval(() => void refresh(), 2000)
    return () => clearInterval(timer)
  }, [])

  const pick = draft ?? state?.vendor ?? 'local'
  const vendor = pick === 'local' ? undefined : pick
  const name = vendor ? SPEECH_VENDOR_NAMES[vendor] : ''
  const saved = !!vendor && !!state?.keys.includes(vendor)

  const change = async (run: () => Promise<unknown>) => {
    setBusy(true); setError(undefined)
    try { await run(); await refresh() }
    catch { setError(t('Yogurt couldn’t change who transcribes.')) }
    finally { setBusy(false) }
  }
  const choose = (value: string) => {
    setKey(''); setError(undefined)
    if (isSpeechVendor(value)) { setDraft(value); return }
    setDraft('local')
    void change(async () => { await window.yogurt.speechCloud.use({}); setDraft(undefined) })
  }
  const save = () => {
    if (!vendor || busy || (!key.trim() && !saved)) return
    void change(async () => {
      const r = await window.yogurt.speechCloud.use({ vendor, ...(key.trim() ? { key } : {}) })
      if (!r.ok) { setError(r.error); return }
      setKey(''); setDraft(undefined)
    })
  }
  const remove = () => void change(async () => { await window.yogurt.speechCloud.removeKey(vendor!); setKey(''); setDraft(undefined) })

  const problem = error ?? (vendor && vendor === state?.vendor ? state.problem : undefined)
  const field = (part: string) => `${id}-${part}`
  return <section aria-labelledby={field('heading')} data-testid="settings-speech-cloud">
    <div className="settings-models-heading">
      <h2 id={field('heading')} className="settings-section-heading">{t('Transcription')}</h2>
    </div>
    <LoadingContent pending={!state} skeleton={<div className="settings-group"><div className="settings-row"><div className="settings-row-copy"><p className="settings-label">{t('Transcribed by')}</p><p className="settings-description">{t('Choose what turns speech into text.')}</p></div></div></div>}>
      {state && <div className="settings-group">
        <div className="settings-row">
          <div className="settings-row-copy">
            <SettingsLabel htmlFor={field('vendor')}>{t('Transcribed by')}</SettingsLabel>
            <p id={field('about')} className="settings-description">{t('Choose what turns speech into text.')}</p>
          </div>
          <SettingsSelect id={field('vendor')} data-testid="speech-cloud-choice" aria-describedby={field('about')} disabled={busy} value={pick} onValueChange={choose}
            items={[{ value: 'local', label: t('This computer') }, ...SPEECH_VENDORS.map(v => ({ value: v, label: SPEECH_VENDOR_NAMES[v] }))]} />
          {vendor && <p data-testid="speech-cloud-privacy" className="settings-description settings-row-status settings-row-feedback">
            <Globe size={13} aria-hidden="true" />
            <span>{t('Meeting audio is sent to {name} and billed to your {name} account. This computer transcribes when {name} can’t.', { name })}</span>
          </p>}
        </div>
        {vendor && <form className="settings-row" onSubmit={e => { e.preventDefault(); save() }}>
          <label htmlFor={field('key')} className="settings-row-copy settings-label">{t('API key')}</label>
          <input id={field('key')} data-testid="speech-cloud-key" className="settings-name-field notes-ai-field" type="password" autoComplete="off" spellCheck={false} disabled={busy}
            placeholder={saved ? '••••••••' : ''} value={key} onChange={e => { setError(undefined); setKey(e.target.value) }} />
          <SettingsActions className="settings-row-actions">
            {saved && <button type="button" data-testid="speech-cloud-remove" className="workspace-button settings-action" disabled={busy} onClick={remove}>{t('Remove key')}</button>}
            <button type="submit" data-testid="speech-cloud-save" className="workspace-button primary settings-action" disabled={busy || (!key.trim() && !saved)} aria-busy={busy || undefined}>
              {busy ? <><LoaderCircle size={13} aria-hidden="true" className="animate-spin motion-reduce:animate-none" />{t('Testing…')}</> : t('Test and save')}
            </button>
          </SettingsActions>
        </form>}
        {problem && <div className="settings-row">
          <SettingsStatus role="alert" data-testid="speech-cloud-problem" className="settings-fn-info notes-ai-banner">
            <CircleAlert size={14} aria-hidden="true" />
            <p>{problem}</p>
          </SettingsStatus>
        </div>}
        {vendor && vendor === state.vendor && <div className="settings-row">
          <div className="settings-row-copy">
            <span className="settings-label" id={field('recordings-label')}>{t('Also use it for recordings and uploaded files')}</span>
            <SettingsInfo id={field('recordings-description')}>{t('Used when a saved recording is transcribed again, and for files you upload.')}</SettingsInfo>
          </div>
          <SettingsToggle data-testid="speech-cloud-recordings" role="switch" aria-checked={state.recordings} aria-labelledby={field('recordings-label')}
            aria-describedby={field('recordings-description')} className="settings-toggle" disabled={busy}
            onClick={() => window.yogurt.speechCloud.setRecordings(!state.recordings).then(refresh, () => setError(t('Yogurt couldn’t change who transcribes.')))}>
            <span className="settings-toggle-knob" />
          </SettingsToggle>
        </div>}
      </div>}
    </LoadingContent>
  </section>
}
