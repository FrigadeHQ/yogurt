import { useCallback, useEffect, useRef, useState } from 'react'
import { acceleratorOf, DICTATION_SHORTCUTS, sameShortcut, shortcutLabel, soloShortcutFrom, systemShortcut, type DictationSettings } from '../../../shared/dictation'
import { t } from '../../../shared/i18n'
import { Popover } from '@base-ui/react/popover'
import { ShortcutKeys } from './ShortcutKeys'
import { SettingsSelect } from './SettingsKit'

const mac = () => window.yogurt.platform === 'darwin'
type ShortcutState = Pick<DictationSettings, 'shortcut' | 'taken'> & Partial<Pick<DictationSettings, 'on' | 'canPaste' | 'fnStatus'>>

export function ShortcutSetting({ kind, s, onChange, onRefresh }: {
  kind: 'dictation' | 'mic' | 'recording' | 'open'; s: ShortcutState; onChange(shortcut: string): void; onRefresh?(): void
}) {
  const dictation = kind === 'dictation', enabled = !dictation || !!s.on
  const prefix = kind
  const [recording, setRecording] = useState(false)
  const [shortcutFocused, setShortcutFocused] = useState(false)
  const picking = useRef(false)
  const shortcutButton = useRef<HTMLButtonElement>(null)
  const [invalid, setInvalid] = useState(false)
  const [fnAction, setFnAction] = useState<boolean | null>()
  const [open, setOpen] = useState(false)
  const [liveKeys, setLiveKeys] = useState('')
  const capture = useRef<HTMLButtonElement>(null)
  const customPending = useRef(false)
  const cancel = useCallback(() => { picking.current = false; setRecording(false) }, [])
  const close = useCallback(() => { cancel(); setOpen(false); setInvalid(false); customPending.current = false }, [cancel])
  const begin = () => { picking.current = true; setRecording(true); setInvalid(false); setLiveKeys(''); capture.current?.focus() }
  useEffect(() => { if (!enabled) close() }, [enabled, close])
  const choose = useCallback((shortcut: string) => {
    onChange(shortcut)
    setLiveKeys('')
    setInvalid(false)
    cancel()
  }, [cancel, onChange])
  useEffect(() => {
    if (!open) return
    const api = window.yogurt.dictation
    const off = dictation ? api.onFnPicked(valid => {
      if (!picking.current) return
      if (valid) choose('Fn')
      else setInvalid(true)
    }) : () => {}
    api.pick(true)
    window.yogurt.micShortcut.pick(true)
    window.yogurt.recordingShortcut.pick(true)
    window.yogurt.openShortcut.pick(true)
    window.addEventListener('blur', close)
    return () => { api.pick(false); window.yogurt.micShortcut.pick(false); window.yogurt.recordingShortcut.pick(false); window.yogurt.openShortcut.pick(false); off(); window.removeEventListener('blur', close) }
  }, [open, close, choose, dictation])
  const showFn = dictation && mac() && (shortcutFocused || recording || s?.shortcut === 'Fn')
  useEffect(() => {
    if (!showFn) return
    let current = true
    const check = () => { void window.yogurt.dictation.fnSystemAction().then(value => { if (current) setFnAction(value) }) }
    check()
    window.addEventListener('focus', check)
    return () => { current = false; window.removeEventListener('focus', check) }
  }, [showFn])

  function keyDown(e: React.KeyboardEvent) {
    if (e.nativeEvent?.isComposing) return
    const plain = !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey
    if (e.key === 'Escape' || e.key === 'Enter' && plain) { e.preventDefault(); e.stopPropagation(); close(); return }
    if (e.key === 'Tab') { cancel(); return }
    if ((e.key === 'Backspace' || e.key === 'Delete') && plain) { e.preventDefault(); e.stopPropagation(); if (!e.repeat) choose(''); return }
    if (!picking.current) return
    e.preventDefault(); e.stopPropagation()
    if (e.repeat) return
    if (e.key !== 'Fn' && e.getModifierState('Fn')) { setInvalid(true); return }
    const accel = acceleratorOf(e, mac())
    const held = [e.ctrlKey && 'Control', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && (mac() ? 'Command' : 'Super')].filter(Boolean).join('+')
    setLiveKeys(shortcutLabel(accel || held || (e.key === 'Fn' ? 'Fn' : ''), mac()))
    if (accel && (kind === 'recording' || kind === 'open') && systemShortcut(accel, mac())) setInvalid(true)
    else if (accel) choose(accel)
    else if (!['Control', 'Alt', 'Shift', 'Meta'].includes(e.key) && !(dictation && mac() && e.key === 'Fn')) setInvalid(true)
  }
  function keyUp(e: React.KeyboardEvent) {
    if (!picking.current) return
    const solo = dictation && !invalid && soloShortcutFrom(e, mac())
    if (dictation && mac() && e.key === 'Fn' && !invalid && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) choose('Fn')
    else if (solo) choose(solo)
    else if (['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)) setInvalid(true)
  }

  const keys = shortcutLabel(s.shortcut, mac())
  const presets = dictation ? DICTATION_SHORTCUTS[window.yogurt.platform] ?? [] : []
  const preset = presets.find(value => sameShortcut(value, s.shortcut, mac()))
  const custom = !!s.shortcut && !preset
  const presetName = (value: string) => value === 'Fn' ? 'Fn' : value === 'RightOption' ? t('Right {key}', { key: 'Option' }) : value === 'RightCommand' ? t('Right {key}', { key: 'Command' }) : t('Default')
  const label = dictation ? t('Shortcut') : kind === 'recording' ? t('Start or stop recording') : kind === 'open' ? t('Open Yogurt') : t('Mute microphone')
  return (
      <div className="settings-row" onFocus={() => setShortcutFocused(true)}
        onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setShortcutFocused(false) }}>
        <div className="settings-row-copy">
          <p className="settings-label" data-settings-keywords={t('Keyboard shortcuts')}>{label}</p>
          <p className="settings-description" id={`${prefix}-shortcut-hint`} data-testid={`${prefix}-shortcut-hint`}>
            {s.taken && !recording ? t('This shortcut is already in use. Pick a different one.') : dictation ? t('Hold to talk, or tap to start and stop.') : kind === 'recording' ? t('A keyboard shortcut that works in any app.') : kind === 'open' ? t('Opens Yogurt’s window from any app.') : t('Works while recording, from any app. Choose keys your call app doesn’t use for mute; Yogurt receives them instead.')}
          </p>
          <div id={`${prefix}-key-feedback`} aria-live="polite">
            {invalid && <p className="settings-description">{t('That key can’t be used. Try another shortcut.')}</p>}
            {/* Keep the hint's space on blur so the next control stays under the pointer through mouseup. */}
            {dictation && mac() && <div className={showFn ? undefined : 'invisible'} inert={!showFn}>
              {(s.fnStatus === 'permission' || !s.canPaste) && <button className="text-action" onMouseDown={e => e.preventDefault()} onClick={() => { cancel(); void window.yogurt.permissions.open('accessibility').then(onRefresh) }}>{t('Allow Accessibility to use Fn.')}</button>}
              {s.fnStatus === 'unavailable' && <p className="settings-description">{t('Fn is unavailable.')}</p>}
              {s.shortcut === 'Fn' && fnAction !== undefined && fnAction !== false && <p className="settings-description">{fnAction && t('macOS also uses Fn.')} {t('In System Settings → Keyboard, set “Press 🌐 key to” to “Do Nothing”.')}</p>}
            </div>}
          </div>
        </div>
        <Popover.Root open={open && enabled} onOpenChange={next => { if (next) { setOpen(true); begin() } else close() }}>
          {dictation ? <SettingsSelect triggerRef={shortcutButton} disabled={!enabled} data-testid="dictation-shortcut"
            value={preset ?? s.shortcut} display={keys ? <ShortcutKeys value={keys} /> : t('No shortcut set.')}
            aria-describedby="dictation-shortcut-hint" aria-label={keys ? t('Change shortcut {keys}', { keys }) : t('Shortcut')}
            data-taken={s.taken || undefined} items={[
              ...presets.map(value => ({ value, label: <span className="settings-shortcut-choice"><ShortcutKeys value={value === 'RightOption' ? '⌥' : value === 'RightCommand' ? '⌘' : shortcutLabel(value, mac())} /><span>{presetName(value)}</span></span> })),
              ...(custom ? [{ value: s.shortcut, label: <ShortcutKeys value={keys} />, divider: true }] : []),
              { value: 'custom', label: t('Custom shortcut…'), divider: !custom },
            ]} onValueChange={value => {
              // Removing a custom item can make Select propose a fallback; the recorder owns changes while open.
              if (open) return
              if (value === 'custom') customPending.current = true
              else choose(value)
            }}
            finalFocus={() => !customPending.current}
            onClosed={() => { if (customPending.current) { setOpen(true); begin() } }} /> :
          <Popover.Trigger ref={shortcutButton} type="button" disabled={!enabled} data-testid={`${prefix}-shortcut`}
            aria-describedby={`${prefix}-shortcut-hint`} aria-label={keys ? t('Change shortcut {keys}', { keys }) : t('Shortcut')}
            className="settings-select settings-shortcut-trigger" data-taken={s.taken || undefined}>
            {keys ? <ShortcutKeys value={keys} /> : t('No shortcut set.')}
          </Popover.Trigger>}
          {open && enabled && <Popover.Portal>
            <Popover.Positioner anchor={shortcutButton} side="top" align="end" sideOffset={8} collisionPadding={16} positionMethod="fixed" className="settings-shortcut-positioner">
              <Popover.Popup data-testid={`${prefix}-shortcut-recorder`} data-shortcut-recorder aria-label={label}
                className="settings-shortcut-popover" initialFocus={capture} finalFocus={shortcutButton}>
                <div className="settings-shortcut-capture">
                  <p className="settings-description" id={`${prefix}-recorder-hint`}>{recording ? t('Press new shortcut') : t('Keyboard shortcuts')}</p>
                  <button ref={capture} type="button" data-testid={`${prefix}-shortcut-capture`} className="settings-shortcut-keys"
                    aria-label={t('Press new shortcut')} aria-describedby={`${prefix}-recorder-hint ${prefix}-recorder-status`} aria-pressed={recording}
                    onClick={begin} onKeyDown={keyDown} onKeyUp={keyUp}>
                    {recording ? liveKeys ? <ShortcutKeys value={liveKeys} /> : <span aria-hidden="true">…</span> : keys ? <ShortcutKeys value={keys} /> : t('No shortcut set.')}
                  </button>
                  <p id={`${prefix}-recorder-status`} className="settings-description" role="status">
                    {invalid ? t('That key can’t be used. Try another shortcut.') : s.taken ? t('This shortcut is already in use. Pick a different one.') : '\u00a0'}
                  </p>
                </div>
                <footer>
                  <span className="settings-label">{label}</span>
                  <button type="button" className="ghost-btn" disabled={!keys} onClick={() => { choose(''); capture.current?.focus() }} aria-label={t('Clear shortcut')}><ShortcutKeys value="⌫" />{t('Clear')}</button>
                  <Popover.Close className="ghost-btn">{t('Close')}<ShortcutKeys value="Esc" /><ShortcutKeys value="↵" /></Popover.Close>
                </footer>
              </Popover.Popup>
            </Popover.Positioner>
          </Popover.Portal>}
        </Popover.Root>
      </div>
  )
}
