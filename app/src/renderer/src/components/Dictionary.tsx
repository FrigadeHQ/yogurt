import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { t } from '../../../shared/i18n'
import { dictionaryError, dictionaryText, type DictionaryEntry, type DictionaryProblem } from '../../../shared/dictionary'
import { MAX_TERM } from '../../../shared/jargon'
import { SettingsInfo, SettingsStatus, titleOnOverflow } from './SettingsKit'
import { Check, Pencil, Plus, Trash2, X } from './Icons'

type Kind = 'words' | 'replacements'
type Target = Kind | 'edit' | 'load'
type Draft = { word: string; heardAs: string }
const blank = { word: '', heardAs: '' }
const problemText = (problem: DictionaryProblem) => problem === 'duplicate' ? t('That word or spelling is already in the dictionary.')
  : problem === 'full' ? t('The list is full.') : t('Use words or phrases of up to {limit} characters.', { limit: MAX_TERM })

export function Dictionary() {
  const [entries, setEntries] = useState<DictionaryEntry[]>()
  const [drafts, setDrafts] = useState({ words: blank, replacements: blank })
  const [editing, setEditing] = useState<(Draft & { original: string })>()
  const [error, setError] = useState<{ target: Target; text: string }>()
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const word = useRef<HTMLInputElement>(null)
  const heard = useRef<HTMLInputElement>(null)
  const editHeard = useRef<HTMLInputElement>(null)
  const restoreFocus = useRef<Kind | undefined>(undefined)
  const id = useId()
  const load = () => window.yogurt.settings.get().then(p => { setEntries(p.dictionary); setError(undefined) }, () => setError({ target: 'load', text: t("Couldn't load settings.") }))
  useEffect(() => {
    let current = true
    const off = window.yogurt.settings.onDictionary(next => { current = false; setEntries(next) })
    void window.yogurt.settings.get().then(p => { if (current) setEntries(p.dictionary) }, () => { if (current) setError({ target: 'load', text: t("Couldn't load settings.") }) })
    return () => { current = false; off() }
  }, [])
  useEffect(() => { if (editing) editHeard.current?.focus() }, [editing?.original])
  useEffect(() => {
    if (!busy && restoreFocus.current) {
      (restoreFocus.current === 'words' ? word.current : heard.current)?.focus()
      restoreFocus.current = undefined
    }
  }, [busy, editing, drafts])
  const clear = (target: Exclude<Target, 'load'>) => {
    if (target === 'edit') setEditing(undefined)
    else setDrafts(previous => ({ ...previous, [target]: blank }))
    restoreFocus.current = target === 'words' ? 'words' : 'replacements'
    setError(undefined)
  }
  const save = async (next: DictionaryEntry[], target: Exclude<Target, 'load'>) => {
    if (pending.current) return false
    const problem = dictionaryError(next)
    if (problem) { setError({ target, text: problemText(problem) }); return false }
    pending.current = true; setBusy(true); setError(undefined)
    try {
      const result = await window.yogurt.settings.setDictionary(next)
      if (result.error) { setError({ target, text: problemText(result.error) }); return false }
      setEntries(result.entries)
      return true
    } catch { setError({ target, text: t("Couldn't save your changes") }); return false }
    finally { pending.current = false; setBusy(false) }
  }
  const submit = async (target: Exclude<Target, 'load'>) => {
    const draft = target === 'edit' ? editing : drafts[target]
    if (!draft || !entries || pending.current) return
    const entry = { word: dictionaryText(draft.word), heardAs: target === 'words' ? [] : draft.heardAs.split(/[,\n،，]/).map(dictionaryText).filter(Boolean) }
    if (target !== 'words' && !entry.heardAs.length) { setError({ target, text: problemText('invalid') }); return }
    if (target === 'edit' && !entries.some(entry => entry.word === editing?.original)) { setError({ target, text: t("Couldn't save your changes") }); return }
    const next = target === 'edit' ? entries.map(previous => previous.word === editing?.original ? entry : previous) : [...entries, entry]
    if (await save(next, target)) clear(target)
  }
  const remove = async (entry: DictionaryEntry, kind: Kind) => {
    if (!entries) return
    restoreFocus.current = kind
    if (!await save(entries.filter(previous => previous.word !== entry.word), kind)) restoreFocus.current = undefined
  }
  const feedback = (target: Target) => error?.target === target && <SettingsStatus role="alert" id={`${id}-${target}-error`} data-testid="dictionary-error">{error.text}</SettingsStatus>
  const form = (target: Exclude<Target, 'load'>) => {
    const draft = target === 'edit' ? editing : drafts[target]
    if (!draft) return null
    const replacement = target !== 'words', disabled = busy || (!!editing && target !== 'edit')
    const change = (patch: Partial<Draft>) => {
      setError(undefined)
      if (target === 'edit') setEditing(previous => previous && { ...previous, ...patch })
      else setDrafts(previous => ({ ...previous, [target]: { ...previous[target], ...patch } }))
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.nativeEvent.isComposing && !busy) { event.preventDefault(); event.stopPropagation(); clear(target) }
    }
    const invalid = error?.target === target
    const errorId = invalid ? `${id}-${target}-error` : undefined
    return <form data-testid={`dictionary-form-${target}`} className={replacement ? 'dictionary-inline-form dictionary-columns' : 'dictionary-inline-form dictionary-word-form'}
      onSubmit={event => { event.preventDefault(); if (!disabled) void submit(target) }} onKeyDown={escape}>
      {replacement && <div className="dictionary-heard-cell">
        <input ref={target === 'edit' ? editHeard : heard} data-testid={target === 'edit' ? 'dictionary-edit-heard' : 'dictionary-heard'} className="settings-name-field" aria-label={t('Heard as')} placeholder={t('Heard as')}
          aria-describedby={`${id}-spellings-hint`} aria-invalid={invalid || undefined} aria-errormessage={errorId} dir="auto" autoComplete="off" spellCheck={false} required disabled={disabled} value={draft.heardAs} onChange={event => change({ heardAs: event.target.value })} />
        <span className="dictionary-arrow" aria-hidden="true">→</span>
      </div>}
      <input ref={target === 'words' ? word : undefined} data-testid={target === 'edit' ? 'dictionary-edit-word' : replacement ? 'dictionary-replacement' : 'dictionary-word'} className="settings-name-field"
        aria-label={replacement ? t('Write as') : t('Add word')} placeholder={replacement ? t('Write as') : t('Add word')} aria-invalid={invalid || undefined} aria-errormessage={errorId}
        dir="auto" autoComplete="off" spellCheck={false} maxLength={MAX_TERM} required disabled={disabled} value={draft.word} onChange={event => change({ word: event.target.value })} />
      <div className="dictionary-actions">
        <button type="submit" className="ghost-btn" disabled={disabled} aria-label={target === 'edit' ? t('Save') : replacement ? t('Add replacement') : t('Add word')} title={target === 'edit' ? t('Save') : replacement ? t('Add replacement') : t('Add word')}>
          {target === 'edit' ? <Check size={14} aria-hidden="true" /> : <Plus size={14} aria-hidden="true" />}
        </button>
        {target === 'edit' && <button type="button" className="ghost-btn" disabled={busy} aria-label={t('Cancel')} title={t('Cancel')} onClick={() => clear('edit')}><X size={14} aria-hidden="true" /></button>}
      </div>
    </form>
  }
  return <div data-testid="dictionary">
    {!entries ? <SettingsStatus>{error?.text || t('Loading…')}{error && <button className="text-action" onClick={() => void load()}>{t('Try again')}</button>}</SettingsStatus> : <>
      {(['words', 'replacements'] as const).map(kind => {
        const items = entries.filter(entry => (entry.heardAs.length > 0) === (kind === 'replacements'))
        const title = kind === 'words' ? t('Words') : t('Replacements')
        return <section key={kind} data-testid={`dictionary-${kind}`} aria-labelledby={`${id}-${kind}`}>
          <h3 id={`${id}-${kind}`} className="settings-section-heading" data-settings-keywords={kind === 'words' ? t('Custom words') : `${t('Heard as')} ${t('Write as')}`}>
            {title} <SettingsInfo>{kind === 'words' ? t('Words and names to spell correctly.') : `${t('Replace heard spellings in new transcripts and dictations.')} ${t('Separate spellings with commas.')}`}</SettingsInfo>
          </h3>
          {kind === 'replacements' && <span id={`${id}-spellings-hint`} className="sr-only">{t('Separate spellings with commas.')}</span>}
          <div className="settings-group settings-group-content">
          {form(kind)}
          {feedback(kind)}
          {kind === 'words' ? <ul className="dictionary-words-list" aria-label={title}>
            {items.map(entry => <li key={entry.word} className="settings-jargon-chip" data-testid="dictionary-entry">
              <span dir="auto" onMouseEnter={titleOnOverflow}>{entry.word}</span>
              <button type="button" className="settings-jargon-remove" disabled={busy || !!editing} aria-label={t('Remove {name}', { name: entry.word })} title={t('Remove {name}', { name: entry.word })} onClick={() => void remove(entry, kind)}><X size={12} aria-hidden="true" /></button>
            </li>)}
          </ul> : <>
            {items.length > 0 && <div className="dictionary-columns dictionary-column-headings" aria-hidden="true"><span>{t('Heard as')}</span><span>{t('Write as')}</span><span /></div>}
            <ul className="dictionary-replacements-list" aria-label={title}>
              {items.map(entry => <li key={entry.word} data-testid="dictionary-entry">
                {editing?.original === entry.word ? <>{form('edit')}{feedback('edit')}</> : <div className="dictionary-columns dictionary-replacement-row">
                  <div className="dictionary-heard-cell"><span className="truncate" onMouseEnter={event => titleOnOverflow(event, entry.heardAs.join(', '))}><span className="sr-only">{t('Heard as')} </span><bdi>{entry.heardAs.join(', ')}</bdi></span><span className="dictionary-arrow" aria-hidden="true">→</span></div>
                  <span className="truncate" onMouseEnter={event => titleOnOverflow(event, entry.word)}><span className="sr-only">{t('Write as')} </span><bdi>{entry.word}</bdi></span>
                  <div className="dictionary-actions">
                    <button className="ghost-btn" disabled={busy || !!editing} aria-label={t('Edit {name}', { name: entry.word })} title={t('Edit {name}', { name: entry.word })} onClick={() => { setError(undefined); setEditing({ original: entry.word, word: entry.word, heardAs: entry.heardAs.join(', ') }) }}><Pencil size={14} aria-hidden="true" /></button>
                    <button className="ghost-btn" disabled={busy || !!editing} aria-label={t('Remove {name}', { name: entry.word })} title={t('Remove {name}', { name: entry.word })} onClick={() => void remove(entry, kind)}><Trash2 size={14} aria-hidden="true" /></button>
                  </div>
                </div>}
              </li>)}
            </ul>
          </>}
          </div>
        </section>
      })}
    </>}
  </div>
}
