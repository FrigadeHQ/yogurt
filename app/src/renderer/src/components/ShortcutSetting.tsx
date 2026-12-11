import { useCallback, useEffect, useRef, useState } from 'react'
import { acceleratorOf, DICTATION_SHORTCUTS, shortcutLabel, soloShortcutFrom, systemShortcut, type DictationSettings } from '../../../shared/dictation'
import { t } from '../../../shared/i18n'
import { usePopoverPresence } from '../motion'
import { Check, ChevronDown, X } from './Icons'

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
  const [open, setOpen] = useState<false | 'pointer' | 'keyboard'>(false)
  const presence = usePopoverPresence(open, open === 'pointer')
  const shortcutMenu = useRef<HTMLDivElement>(null)
  const cancel = useCallback(() => { picking.current = false; setRecording(false) }, [])
  useEffect(() => { if (!enabled) { setOpen(false); cancel() } }, [enabled, cancel])
  const choose = useCallback((shortcut: string) => {
    onChange(shortcut)
    setInvalid(false)
    cancel()
    setOpen(false)
    shortcutButton.current?.focus()
  }, [cancel, onChange])
  useEffect(() => {
    if (!open) return
    const root = shortcutMenu.current
    ;(root?.querySelector<HTMLElement>('[aria-checked="true"]') ?? root?.querySelector<HTMLElement>('[role="menuitemradio"], [role="menuitem"]'))?.focus()
    const away = (e: MouseEvent) => { if (!root?.contains(e.target as Node)) setOpen(false) }
    const blur = () => setOpen(false)
    document.addEventListener('mousedown', away)
    window.addEventListener('blur', blur)
    return () => { document.removeEventListener('mousedown', away); window.removeEventListener('blur', blur) }
  }, [open])
  useEffect(() => {
    if (!recording) return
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
    window.addEventListener('blur', cancel)
    return () => { api.pick(false); window.yogurt.micShortcut.pick(false); window.yogurt.recordingShortcut.pick(false); window.yogurt.openShortcut.pick(false); off(); window.removeEventListener('blur', cancel) }
  }, [recording, cancel, choose, dictation])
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
    if (e.key === 'Backspace' || e.key === 'Delete') { e.preventDefault(); e.stopPropagation(); if (!e.repeat) choose(''); return }
    if (!picking.current) return
    if (e.key === 'Tab' && !e.ctrlKey && !e.altKey && !e.metaKey) { setInvalid(true); cancel(); return }
    e.preventDefault(); e.stopPropagation()
    if (e.key === 'Escape') { setInvalid(false); cancel(); return }
    if (e.repeat) return
    if (e.key !== 'Fn' && e.getModifierState('Fn')) { setInvalid(true); return }
    const accel = acceleratorOf(e, mac())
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
  function menuKey(e: React.KeyboardEvent) {
    if (e.key === 'Tab') { setOpen(false); shortcutButton.current?.focus(); return }
    if (!['Escape', 'ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
    e.preventDefault(); e.stopPropagation()
    if (e.key === 'Escape') { setOpen(false); shortcutButton.current?.focus(); return }
    const items = Array.from(shortcutMenu.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"], [role="menuitem"]') ?? [])
    const at = items.indexOf(document.activeElement as HTMLElement)
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : (at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
    items[next]?.focus()
  }

  const keys = shortcutLabel(s.shortcut, mac())
  const presets = dictation ? DICTATION_SHORTCUTS[window.yogurt.platform] ?? [] : []
  const shortcuts = s.shortcut && !presets.includes(s.shortcut) ? [...presets, s.shortcut] : presets
  const menuRow = 'flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-start text-sm hover:bg-[var(--line)] focus-visible:bg-[var(--line)] focus-visible:outline-none'
  return (
      <div className="settings-row" onFocus={() => setShortcutFocused(true)}
        onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setShortcutFocused(false) }}>
        <div className="settings-row-copy">
          <p className="settings-label" data-settings-keywords={t('Keyboard shortcuts')}>{dictation ? t('Shortcut') : kind === 'recording' ? t('Start or stop recording') : kind === 'open' ? t('Open Yogurt') : t('Mute microphone')}</p>
          <p className="settings-description" data-testid={`${prefix}-shortcut-hint`}>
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
        <div ref={shortcutMenu} className="relative flex-none">
          <div className="dictation-shortcut" data-recording={recording} data-taken={s.taken && !recording} data-disabled={!enabled}>
            <button ref={shortcutButton} type="button" disabled={!enabled} data-testid={`${prefix}-shortcut`} aria-pressed={recording ? true : undefined} aria-describedby={`${prefix}-key-feedback`}
              aria-haspopup={recording ? undefined : 'menu'} aria-expanded={recording ? undefined : !!open}
              aria-label={recording ? t('Press new shortcut') : keys ? t('Change shortcut {keys}', { keys }) : t('Shortcut')}
              className="flex items-center gap-2" onKeyUp={keyUp} onKeyDownCapture={e => {
                if (!picking.current && ['ArrowDown', 'ArrowUp'].includes(e.key)) { e.preventDefault(); setOpen('keyboard') }
                keyDown(e)
              }} onBlur={cancel} onClick={e => {
                e.currentTarget.focus(); setInvalid(false)
                if (recording) cancel()
                else setOpen(o => o ? false : e.detail > 0 ? 'pointer' : 'keyboard')
              }}>
              {recording ? t('Press new shortcut') : keys ? <kbd dir="ltr">{keys}</kbd> : t('No shortcut set.')}
              {!recording && <ChevronDown size={13} aria-hidden="true" />}
            </button>
            {(!!keys || recording) && <button type="button" disabled={!enabled} className="dictation-shortcut-clear" aria-label={t('Clear shortcut')}
              onMouseDown={e => e.preventDefault()} onClick={() => choose('')}><X size={13} aria-hidden="true" /></button>}
          </div>
          {presence.value && enabled && <div role="menu" aria-label={t('Shortcut')} data-testid={`${prefix}-shortcut-menu`} {...presence.props} data-anchor="end" onKeyDown={menuKey}
            className="menu-entry absolute z-30 w-64 rounded-xl border border-line bg-float p-1.5 text-ink shadow-[var(--shadow)] top-full end-0 mt-1">
            {shortcuts.map(shortcut => <button type="button" role="menuitemradio" aria-checked={s.shortcut === shortcut} key={shortcut} className={menuRow} onClick={() => choose(shortcut)}>
              <span dir="ltr">{shortcutLabel(shortcut, mac())}</span>
              <Check size={15} aria-hidden="true" className={`ms-auto shrink-0 ${s.shortcut === shortcut ? '' : 'invisible'}`} />
            </button>)}
            {shortcuts.length > 0 && <div aria-hidden="true" className="mx-2 my-1 h-px bg-[var(--line)]" />}
            <button type="button" role="menuitem" className={menuRow} onClick={() => {
              setOpen(false); shortcutButton.current?.focus(); picking.current = true; setInvalid(false); setRecording(true)
            }}>{t('Define your own…')}</button>
          </div>}
        </div>
      </div>
  )
}
