import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { t } from '../../../shared/i18n'
import { builtInTemplate, canDelete, checkTemplate, cleanText, deletedTemplates, MAX_NAME, MAX_TEMPLATES, MAX_TEXT, MAX_WHEN, templateIn, templateName, templateText, templateWhen,
  type Template, type TemplateId, type TemplateInput, type TemplateProblem } from '../../../shared/summaryTemplates'
import { useTemplates } from '../useTemplates'
import { ChevronLeft, Plus } from './Icons'
import { Modal, ModalClose } from './Modal'
import { SettingsActions, SettingsDisclosure, SettingsInfo, SettingsStatus, titleOnOverflow } from './SettingsKit'

type Draft = { id?: TemplateId; name: string; text: string; when: string }

/** a built-in template keeps only what was changed, so the rest still follows the app, and "when" its language */
function inputOf(d: Draft): TemplateInput {
  const was = d.id ? builtInTemplate(d.id) : undefined
  return { ...(d.id ? { id: d.id } : {}), name: d.name, ...(was && cleanText(d.text) === templateText(was) ? {} : { text: d.text }), ...(was && d.when.trim() === templateWhen(was, t) ? {} : { when: d.when }) }
}
const draftOf = (x: Template): Draft => ({ id: x.id, name: x.name, text: templateText(x), when: templateWhen(x, t) })

const problemText = (problem: TemplateProblem): string => problem === 'name' ? t('Give the template a name.')
  : problem === 'name-taken' ? t('Another template has this name.')
  : problem === 'text' ? t('Describe how to write the summary.')
  : problem === 'full' ? t('The list is full.') : t("Couldn't save your changes")

/** In Settings → Summary options: every summary template, or one of them open to edit in place of the other options (setup.css) */
export function Templates() {
  const templates = useTemplates()
  const [draft, setDraft] = useState<Draft>()
  /** the draft as it was opened, to tell whether leaving would lose anything */
  const [opened, setOpened] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [asking, setAsking] = useState<'discard' | 'delete' | 'reset'>()
  const root = useRef<HTMLDivElement>(null)
  /** what takes the keyboard once the page shows the change: a data-template-focus */
  const focusNext = useRef<string | undefined>(undefined)
  const id = useId()
  /** a deleted template has no row to go back to: New template then */
  const focusOn = (name: string) => [name, 'new'].map((x) => root.current?.querySelector<HTMLElement>(`[data-template-focus="${x}"]`)).find(Boolean)?.focus()
  useEffect(() => {
    const next = focusNext.current
    if (!next) return
    focusNext.current = undefined
    focusOn(next)
  }, [draft])

  const shown = draft?.id ? templateIn(templates, draft.id) : undefined
  const custom = !shown || !!shown.custom
  const dirty = !!draft && JSON.stringify(inputOf(draft)) !== opened
  const open = (next: Draft, focus = 'heading') => { setDraft(next); setOpened(JSON.stringify(inputOf(next))); setError(''); focusNext.current = focus }
  const close = () => { focusNext.current = draft?.id ? `open-${draft.id}` : 'new'; setDraft(undefined); setError(''); setAsking(undefined) }
  const leave = () => { if (dirty) setAsking('discard'); else close() }
  const change = (patch: Partial<Draft>) => { setError(''); setDraft((d) => d && { ...d, ...patch }) }
  const run = async (work: () => Promise<TemplateProblem | undefined>) => {
    if (busy) return
    setBusy(true); setError('')
    try {
      const problem = await work()
      if (problem) setError(problemText(problem)); else close()
    } catch { setError(problemText('invalid')) }
    finally { setBusy(false); setAsking(undefined) }
  }
  const save = () => {
    if (!draft) return
    const input = inputOf(draft), { problem } = checkTemplate(input, templates, t)
    if (problem) { setError(problemText(problem)); return }
    return run(async () => (await window.yogurt.templates.save(input)).problem)
  }
  const confirmed = () => {
    const template = draft?.id
    if (asking === 'discard' || !template) { close(); return }
    return run(async () => { await (asking === 'delete' ? window.yogurt.templates.delete(template) : window.yogurt.templates.reset(template)); return undefined })
  }
  // the button goes away with the last one it brings back
  const restoreDefaults = () => run(async () => { await window.yogurt.templates.restoreDefaults(); focusOn('new'); return undefined })

  if (!draft) return <div ref={root} data-testid="templates">
    <h3 className="settings-section-heading">{t('Templates')}</h3>
    <p className="settings-description template-intro">{t('The AI chooses the best fit for each meeting. You can switch it on the note.')}</p>
    <div className="settings-group">
      {templates.map((x) => <SettingsDisclosure key={x.id} className="settings-detail-link" data-testid={`template-open-${x.id}`} data-template-focus={`open-${x.id}`} onClick={() => open(draftOf(x))}>
        <span className="settings-row-copy">
          <span className="settings-label block truncate" onMouseEnter={titleOnOverflow}><bdi>{templateName(x, t)}</bdi></span>
          <span className="settings-description block truncate" onMouseEnter={titleOnOverflow}><bdi>{templateWhen(x, t) || templateText(x)}</bdi></span>
        </span>
        {x.changed && <span className="settings-detail-value" data-testid="template-changed">{t('Edited')}</span>}
      </SettingsDisclosure>)}
    </div>
    {error && <SettingsStatus role="alert" data-testid="template-error">{error}</SettingsStatus>}
    <SettingsActions>
      <button className="workspace-button" data-testid="template-new" data-template-focus="new" disabled={templates.filter((x) => x.custom).length >= MAX_TEMPLATES}
        onClick={() => open({ name: '', text: '', when: '' }, 'name')}><Plus size={14} aria-hidden="true" />{t('New template')}</button>
      {deletedTemplates(templates).length > 0 && <button type="button" className="ghost-btn" data-testid="template-restore-defaults" disabled={busy} onClick={() => void restoreDefaults()}>{t('Restore default templates')}</button>}
    </SettingsActions>
  </div>

  const name = shown ? templateName(shown, t) : t('New template')
  const escape = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || e.nativeEvent.isComposing || asking) return
    // Settings would close on the same press, and the edits with it
    e.preventDefault(); e.stopPropagation()
    if (!busy) leave()
  }
  const errorId = error ? `${id}-error` : undefined
  return <div ref={root} data-testid="template-editor" className="template-editor" onKeyDown={escape}>
    {asking && <Modal testId="template-ask" role="alertdialog" busy={busy} onCancel={() => setAsking(undefined)}
      title={asking === 'discard' ? t('Discard your changes?') : asking === 'delete' ? t('Delete “{name}”?', { name }) : t('Reset “{name}”?', { name })}
      description={asking === 'discard' ? undefined : asking === 'delete' ? t('Summaries already written with it stay as they are.') : t('Its original text comes back.')}>
      <div className="modal-actions">
        <button data-testid="template-ask-yes" className="modal-button danger" disabled={busy} onClick={() => void confirmed()}>{asking === 'discard' ? t('Discard') : asking === 'delete' ? t('Delete') : t('Reset')}</button>
        <ModalClose data-dialog-cancel disabled={busy} className="workspace-button">{t('Cancel')}</ModalClose>
      </div>
    </Modal>}
    <button type="button" className="ghost-btn settings-back" data-testid="template-back" disabled={busy} onClick={leave}><ChevronLeft size={14} className="rtl:-scale-x-100" aria-hidden="true" />{t('Summary options')}</button>
    <h2 className="settings-heading" tabIndex={-1} data-template-focus="heading"><bdi>{name}</bdi></h2>
    <form data-testid="template-form" onSubmit={(e) => { e.preventDefault(); void save() }}>
      {custom && <>
        <h3 id={`${id}-name`} className="settings-section-heading">{t('Name')}</h3>
        <input data-testid="template-name-field" data-template-focus="name" className="settings-name-field template-field" aria-labelledby={`${id}-name`} aria-describedby={errorId} dir="auto" autoComplete="off" maxLength={MAX_NAME} disabled={busy}
          value={draft.name} onChange={(e) => change({ name: e.target.value })} />
      </>}
      <h3 id={`${id}-when`} className="settings-section-heading">{t('When to use this')} <SettingsInfo id={`${id}-when-hint`}>{shown?.id === 'general' ? t('The AI also uses General when it isn’t sure.') : t('The AI goes by this to choose a template. If it’s empty, only you can pick this one.')}</SettingsInfo></h3>
      <textarea data-testid="template-when" className="settings-name-field template-field" rows={2} aria-labelledby={`${id}-when`} aria-describedby={[`${id}-when-hint`, errorId].filter(Boolean).join(' ')} dir="auto" maxLength={MAX_WHEN} disabled={busy}
        value={draft.when} onChange={(e) => change({ when: e.target.value })} />
      <h3 id={`${id}-text`} className="settings-section-heading">{t('How to write the summary')} <SettingsInfo id={`${id}-text-hint`}>{t('The AI follows this. In every template, it leaves out what the meeting has nothing for and never makes things up.')}</SettingsInfo></h3>
      <textarea data-testid="template-text" className="settings-name-field template-field template-text" rows={12} aria-labelledby={`${id}-text`} aria-describedby={[`${id}-text-hint`, errorId].filter(Boolean).join(' ')} dir="auto" maxLength={MAX_TEXT} disabled={busy}
        placeholder={t('For example: Split this into what we decided and what is still open. Finish with next steps, with a name and date for each.')}
        value={draft.text} onChange={(e) => change({ text: e.target.value })} />
      {error && <SettingsStatus role="alert" id={errorId} data-testid="template-error">{error}</SettingsStatus>}
      <SettingsActions>
        <button type="submit" className="workspace-button primary" data-testid="template-save" disabled={busy || !dirty}>{t('Save')}</button>
        <button type="button" className="workspace-button" data-testid="template-cancel" disabled={busy} onClick={leave}>{t('Cancel')}</button>
        {shown?.changed && <button type="button" className="ghost-btn template-aside" data-testid="template-reset" disabled={busy} onClick={() => setAsking('reset')}>{t('Reset')}</button>}
        {shown && canDelete(shown.id) && <button type="button" className="ghost-btn template-aside" data-testid="template-delete" disabled={busy} onClick={() => setAsking('delete')}>{t('Delete')}</button>}
      </SettingsActions>
    </form>
  </div>
}
