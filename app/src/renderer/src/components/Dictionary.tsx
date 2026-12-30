import { ActionTooltip } from './ActionTooltip'
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { t } from '../../../shared/i18n'
import { addDictionaryWords, changeDictionaryReplacement, dictionaryError, dictionaryTerms, dictionaryText, type DictionaryEntry, type DictionaryProblem } from '../../../shared/dictionary'
import { MAX_TERM, MAX_TERMS } from '../../../shared/jargon'
import { SettingsInfo, SettingsStatus, titleOnOverflow } from './SettingsKit'
import { Check, Pencil, Plus, Trash2, X } from './Icons'

type Kind = 'words' | 'replacements'
type Target = Kind | 'edit' | 'load'
type Draft = { word: string; heardAs: string }
const blank = { word: '', heardAs: '' }
const problemText = (problem: DictionaryProblem) => problem === 'duplicate' ? t('That word or spelling is already in the dictionary.')
  : problem === 'full' ? t('The list is full.') : t('Use words or phrases of up to {limit} characters.', { limit: MAX_TERM })
const fullDictionary = () => t('The dictionary can hold up to {limit} entries.', { limit: MAX_TERMS })

export function Dictionary() {
  const [entries, setEntries] = useState<DictionaryEntry[]>()
  const [drafts, setDrafts] = useState({ words: blank, replacements: blank })
  const [editing, setEditing] = useState<(Draft & { original: Draft })>()
  const [error, setError] = useState<{ target: Target; text: string }>()
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const word = useRef<HTMLTextAreaElement>(null)
  const heard = useRef<HTMLInputElement>(null)
  const editHeard = useRef<HTMLInputElement>(null)
  const restoreFocus = useRef<Kind | HTMLButtonElement | undefined>(undefined)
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
    const target = restoreFocus.current
    if (!busy && target) {
      if (typeof target === 'string') (target === 'words' ? word.current : heard.current)?.focus()
      else target.focus()
      restoreFocus.current = undefined
    }
  }, [busy, editing, drafts, entries])
  useEffect(() => { if (error?.target === 'words') word.current?.focus() }, [error])
  const clear = (target: Exclude<Target, 'load'>) => {
    if (target === 'edit') setEditing(undefined)
    else setDrafts(previous => ({ ...previous, [target]: blank }))
    restoreFocus.current = target === 'words' ? 'words' : 'replacements'
    setError(undefined)
  }
  const save = async (next: DictionaryEntry[], target: Exclude<Target, 'load'>) => {
    if (pending.current) return false
    const problem = dictionaryError(next)
    if (problem) { setError({ target, text: next.length > MAX_TERMS ? fullDictionary() : problemText(problem) }); return false }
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
    if (target === 'words') {
      const next = addDictionaryWords(entries, draft.word)
      if (typeof next === 'string') {
        const text = next === 'full' ? fullDictionary() : problemText(next)
        setError({ target, text })
        return
      }
      if (await save(next, target)) clear(target)
      return
    }
    const entry = { word: dictionaryText(draft.word), heardAs: dictionaryTerms(draft.heardAs) }
    if (!entry.heardAs.length) { setError({ target, text: problemText('invalid') }); return }
    const next = changeDictionaryReplacement(entries, entry, target === 'edit' ? editing?.original : undefined)
    if (!next) { setError({ target, text: t("Couldn't save your changes") }); return }
    if (await save(next, target)) clear(target)
  }
  const remove = async (entry: DictionaryEntry, kind: Kind, button: HTMLButtonElement, spelling?: string) => {
    if (!entries) return
    const next = spelling === undefined ? entries.filter(previous => previous !== entry)
      : changeDictionaryReplacement(entries, null, { word: entry.word, heardAs: spelling })
    if (!next) return
    // Keep a long list in place when the add field has scrolled out of view.
    const field = kind === 'words' ? word.current : heard.current
    const row = button.closest('li')
    const neighbor = row?.nextElementSibling ?? row?.previousElementSibling
    const top = button.closest('.settings-scroll')?.getBoundingClientRect().top ?? 0
    restoreFocus.current = kind === 'replacements' || (field && field.getBoundingClientRect().bottom <= top)
      ? neighbor?.querySelector('button') ?? kind : kind
    if (!await save(next, kind)) restoreFocus.current = undefined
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
      {replacement ? <>
        <input ref={target === 'edit' ? editHeard : heard} data-testid={target === 'edit' ? 'dictionary-edit-heard' : 'dictionary-heard'} className="settings-name-field" aria-label={t('Heard as')} placeholder={t('Heard as')}
          aria-describedby={`${id}-spellings-hint`} aria-invalid={invalid || undefined} aria-errormessage={errorId} dir="auto" autoComplete="off" spellCheck={false} required disabled={disabled} value={draft.heardAs} onChange={event => change({ heardAs: event.target.value })} />
        <span className="dictionary-arrow" aria-hidden="true">→</span>
        <input data-testid={target === 'edit' ? 'dictionary-edit-word' : 'dictionary-replacement'} className="settings-name-field"
          aria-label={t('Write as')} placeholder={t('Write as')} aria-invalid={invalid || undefined} aria-errormessage={errorId}
          dir="auto" autoComplete="off" spellCheck={false} maxLength={MAX_TERM} required disabled={disabled} value={draft.word} onChange={event => change({ word: event.target.value })} />
      </> : <>
        <label className="sr-only" htmlFor={`${id}-word`}>{t('Add word')}</label>
        <textarea ref={word} id={`${id}-word`} data-testid="dictionary-word" className="settings-name-field" rows={1} placeholder={t('Add word')}
          aria-describedby={errorId ?? `${id}-words-hint`} aria-invalid={invalid || undefined}
          dir="auto" autoComplete="off" spellCheck={false} required disabled={disabled} value={draft.word} onChange={event => change({ word: event.target.value })}
          onKeyDown={event => {
            if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
            event.preventDefault()
            event.currentTarget.form?.requestSubmit()
          }} />
      </>}
      <div className="dictionary-actions">
        <ActionTooltip><button type="submit" className="ghost-btn" disabled={disabled} aria-label={target === 'edit' ? t('Save') : replacement ? t('Add replacement') : t('Add word')}>
          {target === 'edit' ? <Check size={14} aria-hidden="true" /> : <Plus size={14} aria-hidden="true" />}
        </button></ActionTooltip>
        {target === 'edit' && <ActionTooltip><button type="button" className="ghost-btn" disabled={busy} aria-label={t('Cancel')} onClick={() => clear('edit')}><X size={14} aria-hidden="true" /></button></ActionTooltip>}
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
            {title} <SettingsInfo>{kind === 'words' ? t('Words and names to spell correctly.') : t('Replace heard spellings in new transcripts and dictations.')}</SettingsInfo>
          </h3>
          <div className={`settings-group settings-group-content${kind === 'replacements' ? ' dictionary-replacements-grid' : ''}`}>
          {form(kind)}
          {feedback(kind)}
          {kind === 'words' ? <p id={`${id}-words-hint`} className="settings-description">{t('Separate words with commas or line breaks (Shift+Enter).')}</p>
            : <p id={`${id}-spellings-hint`} className="settings-description">{t('Separate spellings with commas.')}</p>}
          {kind === 'words' ? <ul className="dictionary-words-list" aria-label={title}>
            {items.map(entry => <li key={entry.word} className="settings-jargon-chip" data-testid="dictionary-entry">
              <span dir="auto" onMouseEnter={titleOnOverflow}>{entry.word}</span>
              <ActionTooltip><button type="button" className="settings-jargon-remove" disabled={busy || !!editing} aria-label={t('Remove {name}', { name: entry.word })} onClick={event => void remove(entry, kind, event.currentTarget)}><X size={12} aria-hidden="true" /></button></ActionTooltip>
            </li>)}
          </ul> : <>
            {items.length > 0 && <div className="dictionary-columns dictionary-column-headings" aria-hidden="true"><span>{t('Heard as')}</span><span /><span>{t('Write as')}</span><span /></div>}
            <ul className="dictionary-replacements-list" aria-label={title}>
              {items.flatMap(entry => entry.heardAs.map(spelling => {
                const name = `${spelling} → ${entry.word}`
                const original = { word: entry.word, heardAs: spelling }
                return <li key={spelling} data-testid="dictionary-entry">
                  {editing?.original.heardAs === spelling && editing.original.word === entry.word ? <>{form('edit')}{feedback('edit')}</> : <div className="dictionary-columns dictionary-replacement-row">
                    <span className="truncate" onMouseEnter={event => titleOnOverflow(event, spelling)}><span className="sr-only">{t('Heard as')} </span><bdi>{spelling}</bdi></span>
                    <span className="dictionary-arrow" aria-hidden="true">→</span>
                    <span className="truncate" onMouseEnter={event => titleOnOverflow(event, entry.word)}><span className="sr-only">{t('Write as')} </span><bdi>{entry.word}</bdi></span>
                    <div className="dictionary-actions">
                      <ActionTooltip><button className="ghost-btn" disabled={busy || !!editing} aria-label={t('Edit {name}', { name })} onClick={() => { setError(undefined); setEditing({ original, ...original }) }}><Pencil size={14} aria-hidden="true" /></button></ActionTooltip>
                      <ActionTooltip><button className="ghost-btn" disabled={busy || !!editing} aria-label={t('Remove {name}', { name })} onClick={event => void remove(entry, kind, event.currentTarget, spelling)}><Trash2 size={14} aria-hidden="true" /></button></ActionTooltip>
                    </div>
                  </div>}
                </li>
              }))}
            </ul>
          </>}
          </div>
        </section>
      })}
    </>}
  </div>
}
