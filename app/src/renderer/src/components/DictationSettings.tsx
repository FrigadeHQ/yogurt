import { useCallback, useEffect, useRef, useState } from 'react'
import { acceleratorOf, shortcutLabel, soloShortcutFrom, type Dictation, type DictationSettings as Settings } from '../../../shared/dictation'
import { t } from '../../../shared/i18n'
import { Check, Copy, Trash2, X } from './Icons'
import { Jargon } from './Jargon'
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
  const [shortcutFocused, setShortcutFocused] = useState(false)
  const picking = useRef(false)
  const shortcutButton = useRef<HTMLButtonElement>(null)
  const [invalid, setInvalid] = useState(false)
  const [fnAction, setFnAction] = useState<boolean | null>()
  const [copyError, setCopyError] = useState<string>()
  const [copied, setCopied] = useState<string>()
  const refresh = useCallback(() => { void window.yogurt.dictation.history().then(setItems) }, [])
  useEffect(() => {
    void window.yogurt.dictation.settings().then(setS)
    refresh()
    // Accessibility is switched on in System Settings: the row updates when the person comes back
    const back = () => { void window.yogurt.dictation.settings().then(setS) }
    window.addEventListener('focus', back)
    const off = window.yogurt.dictation.onHistory(refresh)
    const offSettings = window.yogurt.dictation.onSettings(back)
    return () => { window.removeEventListener('focus', back); off(); offSettings() }
  }, [refresh])

  const cancel = useCallback(() => { picking.current = false; setRecording(false) }, [])
  const choose = useCallback((shortcut: string) => {
    void window.yogurt.dictation.set({ shortcut }).then(setS)
    setInvalid(false)
    cancel()
  }, [cancel])
  useEffect(() => {
    if (!recording) return
    const api = window.yogurt.dictation
    const off = api.onFnPicked(valid => {
      if (!picking.current) return
      if (valid) choose('Fn')
      else setInvalid(true)
    })
    api.pick(true)
    window.addEventListener('blur', cancel)
    return () => { api.pick(false); off(); window.removeEventListener('blur', cancel) }
  }, [recording, cancel, choose])
  const showFn = mac() && (shortcutFocused || recording || s?.shortcut === 'Fn')
  useEffect(() => {
    if (!showFn) return
    let current = true
    const check = () => { void window.yogurt.dictation.fnSystemAction().then(value => { if (current) setFnAction(value) }) }
    check()
    window.addEventListener('focus', check)
    return () => { current = false; window.removeEventListener('focus', check) }
  }, [showFn])

  function keyDown(e: React.KeyboardEvent) {
    if (e.key === 'Backspace' || e.key === 'Delete') { e.preventDefault(); e.stopPropagation(); if (!e.repeat) choose(''); return }
    if (!picking.current) return
    if (e.key === 'Tab' && !e.ctrlKey && !e.altKey && !e.metaKey) { setInvalid(true); cancel(); return }
    e.preventDefault(); e.stopPropagation()
    if (e.key === 'Escape') { setInvalid(false); cancel(); return }
    if (e.repeat) return
    if (e.key !== 'Fn' && e.getModifierState('Fn')) { setInvalid(true); return }
    const accel = acceleratorOf(e, mac())
    if (accel) choose(accel)
    else if (!['Control', 'Alt', 'Shift', 'Meta'].includes(e.key) && !(mac() && e.key === 'Fn')) setInvalid(true)
  }
  function keyUp(e: React.KeyboardEvent) {
    if (!picking.current) return
    const solo = !invalid && soloShortcutFrom(e, mac())
    if (mac() && e.key === 'Fn' && !invalid && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) choose('Fn')
    else if (solo) choose(solo)
    else if (['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)) setInvalid(true)
  }

  if (!s) return null
  if (!s.available) return <div className="settings-group"><div className="settings-row"><p className="settings-description" data-testid="dictation-unavailable">{t('Dictation is not available on Linux.')}</p></div></div>

  const copy = (d: Dictation) => { void window.yogurt.dictation.copy(d.id).then((ok) => { setCopyError(ok ? undefined : d.id); if (!ok) return; setCopied(d.id); setTimeout(() => setCopied((c) => (c === d.id ? undefined : c)), 1500) }) }
  const keys = shortcutLabel(s.shortcut, mac())
  return <>
    <div className="settings-group" data-testid="dictation-settings">
      <div className="settings-row">
        <div className="settings-row-copy">
          <p className="settings-label">{t('Type with your voice')}</p>
          <p className="settings-description">{t('Works wherever you can type, with the shortcut below. Speech is processed on this computer.')} {!s.shortcut && t('No shortcut set.')}</p>
        </div>
        <SettingsToggle data-testid="dictation-toggle" role="switch" aria-checked={s.on} aria-label={t('Type with your voice')} className="settings-toggle"
          onClick={() => window.yogurt.dictation.set({ on: !s.on }).then(setS)}>
          <span className="settings-toggle-knob" />
        </SettingsToggle>
      </div>
      {/* off: only the switch shows; the shortcut and the rest fold out once it's on */}
      <div className="accordion dictation-more" data-open={s.on} inert={!s.on}><div>
        <div className="settings-row" onFocus={() => setShortcutFocused(true)}
          onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setShortcutFocused(false) }}>
          <div className="settings-row-copy">
            <p className="settings-label">{t('Shortcut')}</p>
            <p className="settings-description" data-testid="dictation-shortcut-hint">
              {s.taken && !recording ? t('Another app uses this shortcut. Pick a different one.') : t('Hold to talk, or tap to start and stop. Press Escape twice to cancel.')} {!recording && !s.taken && !!s.shortcut && t('Try it in any text field.')}
            </p>
            <div id="dictation-key-feedback" aria-live="polite">
              {invalid && <p className="settings-description">{t('That key can’t be used. Try another shortcut.')}</p>}
              {/* Keep the hint's space on blur so the next control stays under the pointer through mouseup. */}
              {mac() && <div className={showFn ? undefined : 'invisible'} inert={!showFn}>
                {(s.fnStatus === 'permission' || !s.canPaste) && <button className="text-action" onMouseDown={e => e.preventDefault()} onClick={() => { cancel(); void window.yogurt.permissions.open('accessibility').then(() => window.yogurt.dictation.settings()).then(setS) }}>{t('Allow Accessibility to use Fn.')}</button>}
                {s.fnStatus === 'unavailable' && <p className="settings-description">{t('Fn is unavailable.')}</p>}
                {fnAction !== undefined && fnAction !== false && <p className="settings-description">{fnAction && t('macOS also uses Fn.')} {t('In System Settings → Keyboard, set “Press 🌐 key to” to “Do Nothing”.')}</p>}
              </div>}
            </div>
          </div>
          <div className="dictation-shortcut" data-recording={recording} data-taken={s.taken && !recording} onKeyDownCapture={keyDown} onKeyUp={keyUp}>
            <button ref={shortcutButton} type="button" data-testid="dictation-shortcut" aria-pressed={recording} aria-describedby="dictation-key-feedback"
              aria-label={recording || !keys ? t('Press new shortcut') : t('Change shortcut {keys}', { keys })}
              onBlur={cancel} onClick={e => { e.currentTarget.focus(); picking.current = !picking.current; setInvalid(false); setRecording(picking.current) }}>
              {recording || !keys ? t('Press new shortcut') : <kbd dir="ltr">{keys}</kbd>}
            </button>
            {(!!keys || recording) && <button type="button" className="dictation-shortcut-clear" aria-label={t('Clear shortcut')}
              onMouseDown={e => e.preventDefault()} onClick={() => { choose(''); shortcutButton.current?.focus() }}><X size={13} aria-hidden="true" /></button>}
          </div>
        </div>
        <div className="settings-row">
          <div className="settings-row-copy"><p className="settings-label" id="dictation-sounds-label">{t('Play sounds')}</p></div>
          <SettingsToggle data-testid="dictation-sounds" role="switch" aria-checked={s.playSounds} aria-labelledby="dictation-sounds-label" className="settings-toggle"
            onClick={() => window.yogurt.dictation.set({ playSounds: !s.playSounds }).then(setS)}>
            <span className="settings-toggle-knob" />
          </SettingsToggle>
        </div>
        {s.on && !s.canPaste && (s.pasteDeferred
          ? <div className="settings-row"><button className="text-action" onClick={() => { void window.yogurt.dictation.pasteExplanation(true).then(setS) }}>{t('Allow pasting')}</button></div>
          : <div className="settings-row dictation-permission" role="group" aria-labelledby="dictation-permission-title" aria-describedby="dictation-permission-why" data-testid="dictation-paste-permission">
          <div className="settings-row-copy">
            <p className="settings-label" id="dictation-permission-title">{t('Let Yogurt paste for you')}</p>
            <p className="settings-description" id="dictation-permission-why">{t("To put your words where you're typing, macOS needs to let Yogurt press ⌘V for you. Your words stay on the clipboard either way, so you can paste them with ⌘V. Yogurt skips fields that macOS marks as secure.")}</p>
          </div>
          <div className="dictation-permission-actions">
            <button className="workspace-button primary" data-testid="dictation-allow-paste" onClick={() => { void window.yogurt.dictation.allowPaste().then(() => window.yogurt.dictation.settings()).then(setS) }}>{t('Allow pasting')}</button>
            <button className="text-action" onClick={() => { void window.yogurt.dictation.pasteExplanation(false).then(setS) }}>{t('Not now')}</button>
          </div>
        </div>)}
        <Jargon description={t('Shared with meeting transcripts.')} />
      </div></div>
    </div>

    <div className="accordion dictation-more" data-open={s.on} inert={!s.on}><div>
      <div className="dictation-history-head">
        <h2 className="settings-section-heading">{t('Recent dictations')}</h2>
        {items.length > 0 && <button className="ghost-btn dictation-clear" data-testid="dictation-clear" onClick={() => { void window.yogurt.dictation.clear().then(setItems) }}>{t('Clear all')}</button>}
      </div>
      <ul className="dictation-history" data-testid="dictation-history">
        {items.length === 0
          ? <li className="settings-description">{t('What you dictate shows up here, so you can copy it again.')}</li>
          : items.map((d) => <li className="dictation-item" key={d.id} data-testid="dictation-item">
            <div className="settings-row-copy">
              <p className="dictation-text">{d.text}</p>
              <time className="dictation-time" dateTime={new Date(d.at).toISOString()}>{when(d.at)}</time>
              {copyError === d.id && <p role="alert" className="settings-description">{t('Couldn’t copy. Try again.')}</p>}
            </div>
            <div className="dictation-actions">
              <button className="ghost-btn" aria-label={t('Copy')} title={t('Copy')} onClick={() => copy(d)}>{copied === d.id ? <Check size={14} /> : <Copy size={14} />}</button>
              <button className="ghost-btn" aria-label={t('Delete')} title={t('Delete')} onClick={() => { void window.yogurt.dictation.remove(d.id).then(setItems) }}><Trash2 size={14} /></button>
            </div>
          </li>)}
      </ul>
    </div></div>
  </>
}
