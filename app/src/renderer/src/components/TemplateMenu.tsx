import { usePopoverPresence } from '../motion'
import { ActionTooltip } from './ActionTooltip'
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Check, ChevronDown } from './Icons'
import { SUMMARY_TEMPLATES, type SummaryTemplate } from '../../../shared/summaryTemplates'
import { t } from '../../../shared/i18n'
import { PopupLayer } from './PopupLayer'
import { Modal, ModalClose } from './Modal'

export const templateName = (template: SummaryTemplate) => template === 'one-on-one' ? '1:1' : template === 'standup' ? t('Standup') : t('General')

/**
 * The summary's template beside the note's tabs, where the transcript has its language. Picking another writes the
 * summary again in it, asking first when that would replace edits.
 */
export function TemplateMenu({ template, suggested, edited, unavailable, onPick }: {
  template: SummaryTemplate; suggested?: SummaryTemplate; edited: boolean; /** why the picker stands still */ unavailable?: string; onPick: (template: SummaryTemplate) => void
}) {
  const [open, setOpen] = useState<false | 'pointer' | 'keyboard'>(false)
  const [confirm, setConfirm] = useState<SummaryTemplate>()
  const presence = usePopoverPresence(open)
  const root = useRef<HTMLDivElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    const away = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node) && !menu.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', away)
    return () => document.removeEventListener('mousedown', away)
  }, [open])
  const mountMenu = useCallback((el: HTMLDivElement | null) => {
    menu.current = el
    if (open) el?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus({ preventScroll: true })
  }, [open])
  const choose = (next: SummaryTemplate) => {
    setOpen(false); button.current?.focus({ preventScroll: true })
    if (next === template || unavailable) return
    if (edited) setConfirm(next)
    else onPick(next)
  }
  const onKey = (e: KeyboardEvent) => {
    const rows = Array.from(menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]') ?? [])
    const at = rows.indexOf(document.activeElement as HTMLButtonElement)
    if (e.key === 'Tab') { setOpen(false); button.current?.focus({ preventScroll: true }); return }
    if (!['Escape', 'ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
    e.preventDefault()
    if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); button.current?.focus() }
    else if (e.key === 'Home') rows[0]?.focus()
    else if (e.key === 'End') rows.at(-1)?.focus()
    else rows[(at + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length]?.focus()
  }
  return (
    <div ref={root} className="relative flex min-w-0 items-center">
      {confirm && <Modal testId="template-confirm" role="alertdialog" title={t('Regenerate summary')} description={t('Your edits to the summary will be replaced.')} onCancel={() => setConfirm(undefined)}>
        <div className="modal-actions">
          <button data-testid="template-confirm-yes" className="modal-button primary" disabled={!!unavailable} onClick={() => { setConfirm(undefined); onPick(confirm) }}>{t('Regenerate')}</button>
          <ModalClose data-dialog-cancel data-testid="template-confirm-no" className="workspace-button">{t('Cancel')}</ModalClose>
        </div>
      </Modal>}
      <ActionTooltip label={unavailable ?? t('Summary template')} wrap><button ref={button} data-testid="template-chip" aria-haspopup="menu" aria-expanded={!!open} aria-label={`${t('Summary template')}: ${templateName(template)}`}
        aria-disabled={!!unavailable} aria-description={unavailable} onClick={unavailable ? undefined : (e) => setOpen((o) => o ? false : e.detail > 0 ? 'pointer' : 'keyboard')} className="bar-btn aria-disabled:cursor-default aria-disabled:opacity-40 aria-disabled:hover:bg-transparent aria-disabled:hover:text-muted flex items-center gap-1.5 rounded-md px-1.5 py-1 text-xs leading-5 text-muted hover:text-ink aria-expanded:text-ink">
        <span data-testid="template-name" className="truncate">{templateName(template)}</span>
        <ChevronDown size={11} aria-hidden="true" className="shrink-0" />
      </button></ActionTooltip>
      {presence.value && (
        <PopupLayer anchor={button} offset={4}>
        <div ref={mountMenu} data-testid="template-menu" {...presence.props} data-anchor="end" role="menu" aria-label={t('Summary template')} onKeyDown={onKey}
          className="menu-entry workspace-menu">
          {SUMMARY_TEMPLATES.map((x) => <button key={x} role="menuitemradio" aria-checked={x === template} data-testid={`template-${x}`} onClick={() => choose(x)} className="workspace-menu-row">
            <span>{templateName(x)}</span>
            {x === suggested && <small data-testid="template-suggested" className="text-[11px] text-muted">{t('Suggested')}</small>}
            <Check size={15} aria-hidden="true" className={`ms-auto shrink-0 ${x === template ? '' : 'invisible'}`} />
          </button>)}
        </div>
        </PopupLayer>
      )}
    </div>
  )
}
