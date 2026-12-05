import { useCallback, useEffect, useState } from 'react'
import { acceleratorOf, shortcutLabel, type Dictation, type DictationSettings as Settings } from '../../../shared/dictation'
import { t } from '../../../shared/i18n'
import { Check, Copy, Trash2 } from './Icons'
import { SettingsToggle } from './SettingsToggle'

const mac = () => window.yogurt.platform === 'darwin'

/** When a dictation was made, short: 2:41 PM today, or the date */
function when(at: number): string {
  const d = new Date(at)
  return d.toDateString() === new Date().toDateString()
    ? d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
    : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

/** Settings → Dictation: the switch, the shortcut, Mac's permission to paste, and the dictations so far */
export function DictationSettings() {
  const [s, setS] = useState<Settings>()
  const [items, setItems] = useState<Dictation[]>([])
  const [recording, setRecording] = useState(false)
  const [copied, setCopied] = useState<string>()
  const refresh = useCallback(() => { void window.yogurt.dictation.history().then(setItems) }, [])
  useEffect(() => {
    void window.yogurt.dictation.settings().then(setS)
    refresh()
    // Accessibility is switched on in System Settings: the row updates when the person comes back
    const back = () => { void window.yogurt.dictation.settings().then(setS) }
    window.addEventListener('focus', back)
    const off = window.yogurt.dictation.onHistory(refresh)
    return () => { window.removeEventListener('focus', back); off() }
  }, [refresh])

  // the next key combination pressed becomes the shortcut; Escape leaves it as it was
  useEffect(() => {
    if (!recording) return
    const key = (e: KeyboardEvent) => {
      e.preventDefault(); e.stopPropagation()
      if (e.key === 'Escape') { setRecording(false); return }
      const accel = acceleratorOf(e, mac())
      if (!accel) return
      setRecording(false)
      void window.yogurt.dictation.set({ shortcut: accel }).then(setS)
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [recording])

  if (!s) return null
  if (!s.available) return <div className="settings-group"><div className="settings-row"><p className="settings-description" data-testid="dictation-unavailable">{t('Dictation is not available on Linux.')}</p></div></div>

  const copy = (d: Dictation) => { void navigator.clipboard.writeText(d.text).then(() => { setCopied(d.id); setTimeout(() => setCopied((c) => (c === d.id ? undefined : c)), 1500) }) }
  const keys = shortcutLabel(s.shortcut, mac())
  return <>
    <div className="settings-group" data-testid="dictation-settings">
      <div className="settings-row">
        <div className="settings-row-copy">
          <p className="settings-label">{t('Dictate in any app')}</p>
          <p className="settings-description">{t('Hold your shortcut and talk, or tap it to start and again to stop. Yogurt types what you said where you were typing. Your voice never leaves this computer.')}</p>
        </div>
        <SettingsToggle data-testid="dictation-toggle" role="switch" aria-checked={s.on} aria-label={t('Dictate in any app')} className="settings-toggle"
          onClick={() => { void window.yogurt.dictation.set({ on: !s.on }).then(setS) }}>
          <span className="settings-toggle-knob" />
        </SettingsToggle>
      </div>
      {s.on && <div className="settings-row">
        <div className="settings-row-copy">
          <p className="settings-label">{t('Shortcut')}</p>
          <p className="settings-description" data-testid="dictation-shortcut-hint">
            {recording ? t('Press the keys you want to use.') : s.taken ? t('Another app uses this shortcut. Pick a different one.') : t('Hold to talk, or tap to start and stop. Press Escape twice to cancel.')}
          </p>
        </div>
        <button data-testid="dictation-shortcut" className="dictation-shortcut" data-recording={recording} data-taken={s.taken && !recording} onClick={() => setRecording((r) => !r)}
          aria-label={recording ? t('Press the keys you want to use.') : t('Change shortcut {keys}', { keys })}>
          {recording ? t('Recording…') : <kbd dir="ltr">{keys}</kbd>}
        </button>
      </div>}
      {s.on && !s.canPaste && <div className="settings-row" data-testid="dictation-paste-permission">
        <div className="settings-row-copy">
          <p className="settings-label">{t('Let Yogurt paste for you')}</p>
          <p className="settings-description">{t('Turn on Yogurt in Accessibility so it can paste into other apps. Until then, your words are copied for you to paste.')}</p>
        </div>
        <button className="workspace-button" data-testid="dictation-allow-paste" onClick={() => { void window.yogurt.dictation.allowPaste().then((ok) => { if (ok) void window.yogurt.dictation.settings().then(setS) }) }}>{t('Open System Settings')}</button>
      </div>}
      {s.on && <div className="settings-row">
        <p className="settings-description">{t('Names and words you added in Language settings are spelled your way.')}</p>
      </div>}
    </div>

    {s.on && <>
      <div className="dictation-history-head">
        <h2 className="settings-section-heading">{t('Recent dictations')}</h2>
        {items.length > 0 && <button className="ghost-btn dictation-clear" data-testid="dictation-clear" onClick={() => { void window.yogurt.dictation.clear().then(setItems) }}>{t('Clear all')}</button>}
      </div>
      <div className="settings-group" data-testid="dictation-history">
        {items.length === 0
          ? <div className="settings-row"><p className="settings-description">{t('What you dictate shows up here, so you can copy it again.')}</p></div>
          : items.slice(0, 100).map((d) => <div className="settings-row dictation-item" key={d.id} data-testid="dictation-item">
            <div className="settings-row-copy">
              <p className="dictation-text">{d.text}</p>
              <p className="settings-description">{when(d.at)}</p>
            </div>
            <div className="dictation-actions">
              <button className="ghost-btn" aria-label={t('Copy')} title={t('Copy')} onClick={() => copy(d)}>{copied === d.id ? <Check size={14} /> : <Copy size={14} />}</button>
              <button className="ghost-btn" aria-label={t('Delete')} title={t('Delete')} onClick={() => { void window.yogurt.dictation.remove(d.id).then(setItems) }}><Trash2 size={14} /></button>
            </div>
          </div>)}
      </div>
    </>}
  </>
}
