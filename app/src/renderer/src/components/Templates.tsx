import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { t } from '../../../shared/i18n'
import { builtInTemplate, checkTemplate, listsSteps, MAX_ABOUT, MAX_NAME, MAX_SECTION, MAX_SECTIONS, MAX_TEMPLATES, MAX_WHEN, sectionAbout, sectionTitle, SECTIONS, templateIn, templateName, templateWhen,
  type SectionKey, type Template, type TemplateId, type TemplateInput, type TemplateProblem, type TemplateSection } from '../../../shared/summaryTemplates'
import { useTemplates } from '../useTemplates'
import { ActionTooltip } from './ActionTooltip'
import { ArrowDown, ArrowUp, ChevronLeft, Plus, X } from './Icons'
import { Modal, ModalClose } from './Modal'
import { SettingsActions, SettingsDisclosure, SettingsInfo, SettingsStatus, titleOnOverflow } from './SettingsKit'

/** a section as it is typed: uid keeps its fields apart while it moves */
type Row = { uid: number; key?: SectionKey; title: string; about: string }
type Draft = { id?: TemplateId; name: string; rows: Row[]; when: string }

let uids = 0
const rowOf = (s: TemplateSection): Row => ({ uid: ++uids, key: s.key, title: sectionTitle(s, t), about: sectionAbout(s, t) })
/** a built-in section keeps only what was changed, so the rest still follows the app's language */
function sectionOf({ key, title, about }: Row): TemplateSection {
  if (!key) return { title, about }
  return { key, ...(title.trim() === t(SECTIONS[key].title) ? {} : { title }), ...(about.trim() === t(SECTIONS[key].about) ? {} : { about }) }
}
/** and so does when to use a built-in template */
function inputOf(d: Draft): TemplateInput {
  const was = d.id ? builtInTemplate(d.id) : undefined
  return { ...(d.id ? { id: d.id } : {}), name: d.name, sections: d.rows.map(sectionOf), ...(was && d.when.trim() === templateWhen(was, t) ? {} : { when: d.when }) }
}
const draftOf = (x: Template): Draft => ({ id: x.id, name: x.name, rows: x.sections.map(rowOf), when: templateWhen(x, t) })

const problemText = (problem: TemplateProblem): string => problem === 'name' ? t('Give the template a name.')
  : problem === 'name-taken' ? t('Another template has this name.')
  : problem === 'no-sections' ? t('Add at least one section.')
  : problem === 'section-name' ? t('Give every section a name.')
  : problem === 'section-twice' ? t('Two sections have the same name.')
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
  useEffect(() => {
    const next = focusNext.current
    if (!next) return
    focusNext.current = undefined
    const found = root.current?.querySelector<HTMLElement>(`[data-template-focus="${next}"]`)
    // moved to the end: its button there does nothing more, the other one does
    const other = found?.matches(':disabled') ? found.parentElement?.querySelector<HTMLElement>('button:enabled') : found
    other?.focus()
  }, [draft])

  const shown = draft?.id ? templateIn(templates, draft.id) : undefined
  const custom = !shown || !!shown.custom
  const dirty = !!draft && JSON.stringify(inputOf(draft)) !== opened
  const open = (next: Draft, focus = 'heading') => { setDraft(next); setOpened(JSON.stringify(inputOf(next))); setError(''); focusNext.current = focus }
  const close = () => { focusNext.current = draft?.id ? `open-${draft.id}` : 'new'; setDraft(undefined); setError(''); setAsking(undefined) }
  const leave = () => { if (dirty) setAsking('discard'); else close() }
  const change = (patch: Partial<Draft>) => { setError(''); setDraft((d) => d && { ...d, ...patch }) }
  const changeRow = (uid: number, patch: Partial<Row>) => change({ rows: draft!.rows.map((r) => (r.uid === uid ? { ...r, ...patch } : r)) })
  const move = (at: number, by: -1 | 1) => {
    const rows = [...draft!.rows], [row] = rows.splice(at, 1)
    rows.splice(at + by, 0, row)
    focusNext.current = `${by < 0 ? 'up' : 'down'}-${row.uid}`
    change({ rows })
  }
  const add = () => {
    const rows = [...draft!.rows], row = rowOf({ title: '', about: '' }), last = rows.at(-1)
    // what people will do stays last, where it is looked for a second time
    rows.splice(last && listsSteps(sectionOf(last)) ? rows.length - 1 : rows.length, 0, row)
    focusNext.current = `title-${row.uid}`
    change({ rows })
  }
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

  if (!draft) return <div ref={root} data-testid="templates">
    <h3 className="settings-section-heading">{t('Templates')}</h3>
    <p className="settings-description template-intro">{t('The AI chooses the best fit for each meeting. You can switch it on the note.')}</p>
    <div className="settings-group">
      {templates.map((x) => <SettingsDisclosure key={x.id} className="settings-detail-link" data-testid={`template-open-${x.id}`} data-template-focus={`open-${x.id}`} onClick={() => open(draftOf(x))}>
        <span className="settings-row-copy">
          <span className="settings-label block truncate" onMouseEnter={titleOnOverflow}><bdi>{templateName(x, t)}</bdi></span>
          <span className="settings-description block truncate" onMouseEnter={titleOnOverflow}>{[...(x.layout === 'topics' ? [t('Topics')] : []), ...x.sections.map((s) => sectionTitle(s, t))].join(' · ')}</span>
        </span>
        {x.changed && <span className="settings-detail-value" data-testid="template-changed">{t('Edited')}</span>}
      </SettingsDisclosure>)}
    </div>
    <SettingsActions><button className="workspace-button" data-testid="template-new" data-template-focus="new" disabled={templates.filter((x) => x.custom).length >= MAX_TEMPLATES}
      onClick={() => open({ name: '', rows: [rowOf({ title: '', about: '' }), rowOf({ key: 'steps' })], when: '' }, 'name')}><Plus size={14} aria-hidden="true" />{t('New template')}</button></SettingsActions>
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
      description={asking === 'discard' ? undefined : asking === 'delete' ? t('Summaries already written with it stay as they are.') : t('Its original description and sections come back.')}>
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
      <h3 className="settings-section-heading">{t('Sections')}<SettingsInfo>{shown?.layout === 'topics' ? t('A section for each topic comes first, then these.') : shown?.layout === 'people' ? t('These repeat under each person.') : t('A section the meeting has nothing for is left out.')}</SettingsInfo></h3>
      <div className="settings-group settings-group-content">
        {draft.rows.length > 0 && <ol className="template-sections">
          {draft.rows.map((row, at) => <li key={row.uid} data-testid="template-section">
            <div className="template-section-fields">
              <input data-testid="template-section-title" data-template-focus={`title-${row.uid}`} className="settings-name-field template-field" aria-label={t('Section name')} placeholder={t('Section name')} aria-describedby={errorId} dir="auto" autoComplete="off" maxLength={MAX_SECTION} disabled={busy}
                value={row.title} onChange={(e) => changeRow(row.uid, { title: e.target.value })} />
              <textarea data-testid="template-section-about" className="settings-name-field template-field" rows={1} aria-label={t('What goes in it')} placeholder={t('What goes in it')} dir="auto" maxLength={MAX_ABOUT} disabled={busy}
                value={row.about} onChange={(e) => changeRow(row.uid, { about: e.target.value })} />
            </div>
            <div className="dictionary-actions">
              <ActionTooltip><button type="button" className="ghost-btn" data-template-focus={`up-${row.uid}`} disabled={busy || at === 0} aria-label={t('Move up')} onClick={() => move(at, -1)}><ArrowUp size={14} aria-hidden="true" /></button></ActionTooltip>
              <ActionTooltip><button type="button" className="ghost-btn" data-template-focus={`down-${row.uid}`} disabled={busy || at === draft.rows.length - 1} aria-label={t('Move down')} onClick={() => move(at, 1)}><ArrowDown size={14} aria-hidden="true" /></button></ActionTooltip>
              <ActionTooltip><button type="button" className="ghost-btn" disabled={busy} aria-label={row.title.trim() ? t('Remove {name}', { name: row.title.trim() }) : t('Remove')} onClick={() => { focusNext.current = 'add'; change({ rows: draft.rows.filter((r) => r !== row) }) }}><X size={14} aria-hidden="true" /></button></ActionTooltip>
            </div>
          </li>)}
        </ol>}
        <button type="button" className="workspace-button" data-testid="template-section-add" data-template-focus="add" disabled={busy || draft.rows.length >= MAX_SECTIONS} onClick={add}><Plus size={14} aria-hidden="true" />{t('Add section')}</button>
      </div>
      {error && <SettingsStatus role="alert" id={errorId} data-testid="template-error">{error}</SettingsStatus>}
      <SettingsActions>
        <button type="submit" className="workspace-button primary" data-testid="template-save" disabled={busy || !dirty}>{t('Save')}</button>
        <button type="button" className="workspace-button" data-testid="template-cancel" disabled={busy} onClick={leave}>{t('Cancel')}</button>
        {shown?.changed && <button type="button" className="ghost-btn template-aside" data-testid="template-reset" disabled={busy} onClick={() => setAsking('reset')}>{t('Reset')}</button>}
        {shown?.custom && <button type="button" className="ghost-btn template-aside" data-testid="template-delete" disabled={busy} onClick={() => setAsking('delete')}>{t('Delete')}</button>}
      </SettingsActions>
    </form>
  </div>
}
