import { useCallback, useEffect, useRef, useState } from 'react'
import { acceleratorOf, CONTROL_OPTION, DICTATION_SHORTCUTS, sameShortcut, shortcutLabel, soloChordFrom, soloShortcutFrom, systemShortcut, type DictationSettings } from '../../../shared/dictation'
import { t } from '../../../shared/i18n'
import { Popover } from '@base-ui/react/popover'
import { tx } from '../i18n'
import { toasts } from './TrashToast'
import { Info } from './Icons'
import { ShortcutKeys } from './ShortcutKeys'
import { SettingsInfo, SettingsSelect, SettingsStatus } from './SettingsKit'

const mac = () => window.yogurt.platform === 'darwin'
type ShortcutState = Pick<DictationSettings, 'shortcut' | 'taken'> & Partial<Pick<DictationSettings, 'on' | 'canPaste' | 'fnStatus'>>

function suspendShortcuts(on: boolean) {
  window.yogurt.dictation.pick(on)
  window.yogurt.micShortcut.pick(on)
  window.yogurt.recordingShortcut.pick(on)
  window.yogurt.openShortcut.pick(on)
}

export function ShortcutSetting({ kind, s, onChange, onRefresh, onboarding = false }: {
  kind: 'dictation' | 'mic' | 'recording' | 'open'; s: ShortcutState; onChange(shortcut: string): Promise<ShortcutState>; onRefresh?(): void
  /** First run has a single row, with room for the recorder and keyboard guidance below it. */
  onboarding?: boolean
}) {
  const dictation = kind === 'dictation', enabled = !dictation || !!s.on
  const prefix = kind
  const [recording, setRecording] = useState(false)
  const picking = useRef(false)
  const shortcutButton = useRef<HTMLButtonElement>(null)
  const [invalid, setInvalid] = useState<false | 'modifier' | 'key' | 'taken' | 'save'>(false)
  const [fnAction, setFnAction] = useState<boolean | null>()
  const [liveKeys, setLiveKeys] = useState('')
  const draft = useRef<string | null>(null)
  const chord = useRef<string | null>(null)
  const capture = useRef<HTMLDivElement>(null)
  const restoreFocus = useRef(true)
  const session = useRef(0)
  const saving = useRef(false)
  const customPending = useRef(false)
  const menuOpen = useRef(false)
  const cancel = useCallback((restore = true) => {
    restoreFocus.current = restore
    session.current++
    picking.current = false; draft.current = null; customPending.current = false
    setRecording(false); setLiveKeys(''); setInvalid(false)
  }, [])
  const begin = () => {
    if (!enabled) return
    session.current++; restoreFocus.current = true
    picking.current = true; draft.current = s.shortcut || null; customPending.current = false
    setRecording(true); setInvalid(s.taken ? 'taken' : false); setLiveKeys(shortcutLabel(s.shortcut, mac()))
  }
  useEffect(() => { if (!enabled) cancel(false) }, [enabled, cancel])
  const choose = useCallback(async (shortcut: string) => {
    if (saving.current) return
    const current = session.current
    saving.current = true
    try {
      // Registration can detect another app's shortcut only after leaving picker mode.
      if (picking.current) suspendShortcuts(false)
      const result = await onChange(shortcut)
      if (current !== session.current) return
      if (result.taken) {
        draft.current = shortcut
        setLiveKeys(shortcutLabel(shortcut, mac())); setInvalid('taken')
        picking.current = true; setRecording(true)
        suspendShortcuts(true)
      } else cancel()
    } catch {
      if (current !== session.current) return
      if (picking.current) { setInvalid('save'); suspendShortcuts(true) }
      else toasts.add({ type: 'error', title: t("Couldn't save your changes") })
    } finally { saving.current = false }
  }, [cancel, onChange])
  useEffect(() => {
    if (!recording) return
    const api = window.yogurt.dictation
    const off = dictation ? api.onFnPicked(valid => {
      if (!picking.current || saving.current) return
      if (valid) { draft.current = 'Fn'; setLiveKeys('Fn'); setInvalid(false) }
      else setInvalid('key')
    }) : () => {}
    const blur = () => cancel(false)
    suspendShortcuts(true)
    window.addEventListener('blur', blur)
    return () => { suspendShortcuts(false); off(); window.removeEventListener('blur', blur) }
  }, [recording, cancel, dictation])
  const showFn = dictation && mac() && s.shortcut === 'Fn'
  useEffect(() => {
    if (!showFn) return
    let current = true
    const check = () => {
      // Settings already refreshes permissions on focus. First run also needs to notice a grant.
      if (onboarding) onRefresh?.()
      void window.yogurt.dictation.fnSystemAction().then(value => { if (current) setFnAction(value) })
    }
    check()
    window.addEventListener('focus', check)
    return () => { current = false; window.removeEventListener('focus', check) }
  }, [onboarding, showFn, onRefresh])

  function keyDown(e: React.KeyboardEvent) {
    if (!picking.current || e.nativeEvent?.isComposing) return
    const plain = !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancel(); return }
    if (e.key === 'Tab') return
    e.preventDefault(); e.stopPropagation()
    if (e.repeat || saving.current) return
    if (e.key === 'Enter' && plain) {
      if (draft.current && (!invalid || invalid === 'save')) void choose(draft.current)
      else if (liveKeys && !invalid) setInvalid('modifier')
      return
    }
    if ((e.key === 'Backspace' || e.key === 'Delete') && plain) { void choose(''); return }
    draft.current = null
    // Control+Option held alone becomes the shortcut when one of them is let go (keyUp); any other key or modifier undoes it
    chord.current = dictation ? soloChordFrom(e, mac()) : null
    if (e.key !== 'Fn' && e.getModifierState('Fn')) { setInvalid('key'); return }
    const accel = acceleratorOf(e, mac())
    const mods = [e.ctrlKey && 'Control', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && (mac() ? 'Command' : 'Super')].filter(Boolean)
    setLiveKeys(shortcutLabel(accel || mods.join('+') || (e.key === 'Fn' ? 'Fn' : e.key.toUpperCase()), mac()))
    setInvalid(false)
    if (accel && (kind === 'recording' || kind === 'open') && systemShortcut(accel, mac())) setInvalid(mods.length < 2 && !/^F\d+$/.test(e.code) ? 'modifier' : 'key')
    else if (accel) draft.current = accel
    else if (!['Control', 'Alt', 'Shift', 'Meta'].includes(e.key) && !(dictation && mac() && e.key === 'Fn')) setInvalid(/^(Key[A-Z]|Digit\d|Space)$/.test(e.code) ? 'modifier' : 'key')
  }
  function keyUp(e: React.KeyboardEvent) {
    if (!picking.current || e.nativeEvent?.isComposing || e.key === 'Tab') return
    e.preventDefault(); e.stopPropagation()
    if (saving.current || draft.current || invalid) return
    const solo = dictation && (chord.current || soloShortcutFrom(e, mac()) || (mac() && e.key === 'Fn' && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey ? 'Fn' : ''))
    if (solo) { draft.current = solo; setLiveKeys(shortcutLabel(solo, mac())) }
    else if (['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)) setInvalid('modifier')
  }

  const keys = shortcutLabel(s.shortcut, mac())
  const presets = dictation ? DICTATION_SHORTCUTS[window.yogurt.platform] ?? [] : []
  const preset = presets.find(value => sameShortcut(value, s.shortcut, mac()))
  const custom = !!s.shortcut && !preset
  const presetName = (value: string) => value === 'Fn' ? 'Fn' : value === CONTROL_OPTION ? 'Control + Option' : value === 'RightOption' ? t('Right {key}', { key: 'Option' }) : value === 'RightCommand' ? t('Right {key}', { key: 'Command' }) : t('Default')
  const label = dictation ? t('Shortcut') : kind === 'recording' ? t('Start or stop recording') : kind === 'open' ? t('Open Yogurt') : t('Mute microphone')
  const descriptions = {
    normal: dictation ? t('Hold to talk, or tap to start and stop.') : kind === 'recording' ? t('A keyboard shortcut that works in any app.') : kind === 'open' ? t('Opens Yogurt’s window from any app.') : t('Works while recording, from any app.'),
    taken: t('This shortcut is already in use. Pick a different one.'),
    modifier: mac() ? t('Add one more modifier, like ⇧ or ⌥.') : t('Add one more modifier, like Shift or Alt.'),
    key: t('That key can’t be used. Try another shortcut.'),
    save: t("Couldn't save your changes"),
  }
  const taken = s.taken && !recording
  const needsAccess = s.fnStatus === 'permission' || !s.canPaste
  const explainGlobe = fnAction !== undefined && fnAction !== false
  const fnInfo = showFn && (needsAccess || explainGlobe || s.fnStatus === 'unavailable')
  const describedBy = `${prefix}-shortcut-hint${fnInfo ? ' dictation-fn-info' : ''}`
  const linkError = () => toasts.add({ type: 'error', title: t("Couldn't load this link.") })
  const row = (
    <div className="settings-row">
      <div className="settings-row-copy">
        <span id={`${prefix}-shortcut-label`} className="settings-label" data-settings-keywords={t('Keyboard shortcuts')}>{label}</span>
        {kind === 'mic' && <SettingsInfo>{t('Works while recording, from any app. Choose keys your call app doesn’t use for mute; Yogurt receives them instead.')}</SettingsInfo>}
        <div className="settings-shortcut-description">
          <p className="settings-description" id={`${prefix}-shortcut-hint`} data-testid={`${prefix}-shortcut-hint`} aria-hidden={taken}>{descriptions.normal}</p>
          <p className="settings-shortcut-error" id={`${prefix}-shortcut-error`} data-testid={`${prefix}-shortcut-error`} role="status" aria-live="polite" aria-atomic="true" aria-hidden={!taken}>{descriptions.taken}</p>
        </div>
      </div>
      <div className="settings-shortcut-control" data-presets={dictation || undefined}>
        <Popover.Root open={recording && enabled} onOpenChange={(open, details) => {
          if (open) begin()
          else cancel(details.reason !== 'outside-press' && details.reason !== 'focus-out')
        }}>
          <Popover.Trigger ref={shortcutButton} type="button" disabled={!enabled} data-testid={`${prefix}-shortcut`}
            aria-pressed={recording} aria-invalid={s.taken || undefined} data-taken={s.taken || undefined}
            aria-describedby={describedBy} aria-errormessage={taken ? `${prefix}-shortcut-error` : undefined} aria-label={`${label}: ${keys || t('Add shortcut')}`}
            className="settings-select settings-shortcut-trigger" data-empty={!keys || undefined}>
            {keys ? <ShortcutKeys value={keys} /> : t('Add shortcut')}
          </Popover.Trigger>
          {recording && enabled && <Popover.Portal>
            <Popover.Positioner anchor={shortcutButton} side={onboarding ? 'bottom' : 'left'} align={onboarding ? 'end' : 'center'} sideOffset={8} collisionPadding={16} positionMethod="fixed" className="settings-shortcut-positioner">
              <Popover.Popup ref={capture} data-testid={`${prefix}-shortcut-recorder`} data-shortcut-recorder
                className="settings-shortcut-popover" initialFocus={capture} finalFocus={() => restoreFocus.current ? shortcutButton.current : false}
                aria-label={label} aria-describedby={`${prefix}-recorder-instructions${invalid ? '' : ` ${prefix}-recorder-cue`}`} aria-errormessage={invalid ? `${prefix}-recorder-cue` : undefined} aria-invalid={!!invalid || undefined}
                onKeyDown={keyDown} onKeyUp={keyUp}>
                <div className="settings-shortcut-display" role="status" aria-live="polite" aria-atomic="true">
                  {liveKeys ? <ShortcutKeys value={liveKeys} /> : <span>{t('Press a shortcut')}</span>}
                </div>
                <p id={`${prefix}-recorder-cue`} data-testid={`${prefix}-recorder-cue`} className="settings-shortcut-cue" role="status" aria-live="polite" aria-atomic="true">
                  {invalid ? descriptions[invalid] : draft.current
                    ? tx('{save} to save · {clear} to clear', { save: <ShortcutKeys value="⏎" />, clear: <ShortcutKeys value="⌫" /> })
                    : tx('{key} to cancel', { key: <ShortcutKeys value="Esc" /> })}
                </p>
                <span id={`${prefix}-recorder-instructions`} className="sr-only">{t('Press a shortcut. Esc cancels; Enter saves; Backspace clears.')}</span>
              </Popover.Popup>
            </Popover.Positioner>
          </Popover.Portal>}
        </Popover.Root>
        {dictation && <span className="settings-shortcut-presets"><SettingsSelect disabled={!enabled} data-testid="dictation-shortcut-presets"
          value={preset ?? s.shortcut} display="" aria-label={t('Shortcut')} aria-describedby={describedBy} items={[
            ...presets.map(value => ({ value, label: <span className="settings-shortcut-choice"><ShortcutKeys value={value === 'RightOption' ? '⌥' : value === 'RightCommand' ? '⌘' : shortcutLabel(value, mac())} /><span>{presetName(value)}</span></span> })),
            ...(custom ? [{ value: s.shortcut, label: <ShortcutKeys value={keys} />, divider: true }] : []),
            { value: 'custom', label: t('Custom shortcut…'), divider: !custom },
          ]} onValueChange={value => {
            // Removing a custom item can make Select propose a fallback; only a menu selection changes the shortcut.
            if (!menuOpen.current) return
            if (value === 'custom') customPending.current = true
            else void choose(value)
          }} onOpenChange={open => { menuOpen.current = open }} finalFocus={() => !customPending.current}
          onClosed={() => { if (customPending.current) begin() }} /></span>}
      </div>
      {fnInfo && <SettingsStatus role="note" id="dictation-fn-info" data-testid="dictation-fn-info" className="settings-fn-info settings-description">
        <Info size={14} aria-hidden="true" />
        <div>
          {s.fnStatus === 'unavailable' && <p>{t('Fn is unavailable.')}</p>}
          {needsAccess && <p id="fn-accessibility-hint">
            {tx('In {accessibility}, turn on Yogurt so it can detect Fn.', {
              accessibility: <button type="button" role="link" className="text-action no-drag" data-testid="dictation-accessibility-settings"
                onClick={() => void window.yogurt.permissions.open('accessibility').then(onRefresh).catch(linkError)}>{t('Accessibility')}</button>,
            })}
          </p>}
          {explainGlobe && <p id="globe-hint">
            {tx('In {settings}, set the Globe key to “Do Nothing”.', {
              settings: <button type="button" role="link" className="text-action no-drag" data-testid="dictation-keyboard-settings"
                onClick={() => void window.yogurt.dictation.openKeyboardSettings().catch(linkError)}>{t('Keyboard settings')}</button>,
            })}
          </p>}
        </div>
      </SettingsStatus>}
    </div>
  )
  return onboarding ? <div className="ob-shortcut settings-group">{row}</div> : row
}
