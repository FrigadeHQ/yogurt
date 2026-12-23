import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { directoryNameKey, type CompanyDetails, type DirectoryChange, type DirectoryCompany, type DirectoryPerson, type DirectoryResult } from '../../../shared/directory'
import { t } from '../../../shared/i18n'
import { companyDomain } from '../../../shared/people'
import { ActionTooltip } from '../components/ActionTooltip'
import { ChevronDown, Globe, Plus, Search, X } from '../components/Icons'
import { Modal, ModalClose } from '../components/Modal'

export function CompanyDomains({ company, save, busy }: {
  company: DirectoryCompany; busy: boolean
  save(change: DirectoryChange, onError: (message: string) => void): Promise<DirectoryResult | undefined>
}) {
  const { id, domains, fromDomain } = company
  const [open, setOpen] = useState(false), [draft, setDraft] = useState(''), [error, setError] = useState('')
  const trigger = useRef<HTMLButtonElement>(null), input = useRef<HTMLInputElement>(null), errorId = useId()
  const keepLast = fromDomain && domains.length === 1
  const change = async (domain: string, remove: boolean) => {
    if (!domain.trim() || busy) return
    setError('')
    const result = await save({ action: remove ? 'remove_company_domain' : 'add_company_domain', id, domain }, setError)
    if (result && !remove) setDraft('')
    requestAnimationFrame(() => input.current?.focus())
  }
  return <>
    <button className="company-domains ghost-btn" ref={trigger} data-testid="company-domains" aria-haspopup="dialog"
      onClick={() => { setError(''); setDraft(''); setOpen(true) }}>
      {domains.length ? <><span className="sr-only">{t('Domains')} </span><span dir="ltr">{domains.join(', ')}</span><ChevronDown size={13} aria-hidden="true" /></>
        : <><Plus size={13} aria-hidden="true" />{t('Add domain')}</>}
    </button>
    {open && <Modal title={t('Domains')} busy={busy} className="company-domain-editor" testId="company-domain-editor"
      onCancel={() => { setOpen(false); trigger.current?.focus({ preventScroll: true }) }}>
      <ModalClose className="ghost-btn workspace-icon" disabled={busy} aria-label={t('Close')}><X size={15} aria-hidden="true" /></ModalClose>
      {!!domains.length && <ul>{domains.map(domain => <li key={domain}>
        <Globe size={14} aria-hidden="true" /><span dir="ltr">{domain}</span>
        <ActionTooltip><button type="button" disabled={busy || keepLast} className="ghost-btn workspace-icon"
          aria-label={keepLast ? t('Keep at least one domain') : t('Remove {name}', { name: domain })} onClick={() => change(domain, true)}>
          <X size={14} aria-hidden="true" />
        </button></ActionTooltip>
      </li>)}</ul>}
      <form onSubmit={event => { event.preventDefault(); return change(draft, false) }}>
        <div className="people-email-controls">
          <input data-dialog-focus ref={input} value={draft} readOnly={busy} aria-label={t('Domain')} placeholder={t('Domain')} dir="ltr"
            maxLength={253} autoComplete="off" spellCheck={false} aria-describedby={error ? errorId : undefined}
            className="h-8 min-w-0 flex-1 rounded-md border border-line bg-card px-2.5 text-[13px]" onChange={event => { setDraft(event.target.value); setError('') }} />
          <button type="submit" className="workspace-button" data-testid="company-add-domain" disabled={busy || !draft.trim()}>{t('Add domain')}</button>
        </div>
        {error && <p id={errorId} className="field-error" role="alert">{error}</p>}
      </form>
    </Modal>}
  </>
}

type Tab = 'meetings' | 'people'
export function CompanyTabs({ company, search, people, children }: {
  company: CompanyDetails; search: ReactNode; people(rows: DirectoryPerson[]): ReactNode; children: ReactNode
}) {
  const [tab, setTab] = useState<Tab>('meetings')
  const [filter, setFilter] = useState(false), [query, setQuery] = useState('')
  const panel = useRef<HTMLDivElement>(null), filterButton = useRef<HTMLButtonElement>(null)
  const scroll = useRef<number | null>(null), id = useId()
  const term = directoryNameKey(query)
  const closeFilter = () => {
    setQuery(''); setFilter(false)
    requestAnimationFrame(() => filterButton.current?.focus({ preventScroll: true }))
  }
  // Keep a pinned tab bar in place when a long list is replaced by a short one.
  const resetList = () => {
    const layout = panel.current, scroller = layout?.parentElement
    if (!layout || !scroller) return
    const distance = layout.getBoundingClientRect().top - scroller.getBoundingClientRect().top
    scroll.current = scroller.scrollTop + Math.min(0, distance)
    layout.style.minHeight = scroll.current > 0 ? scroller.clientHeight + 'px' : ''
  }
  useLayoutEffect(() => {
    if (panel.current?.parentElement && scroll.current != null) panel.current.parentElement.scrollTop = scroll.current
    scroll.current = null
  }, [tab, query])
  const select = (next: Tab) => {
    if (tab === next) return
    resetList()
    setTab(next)
    setFilter(!!query)
  }
  const labels = { meetings: t('Meetings'), people: t('People') }
  const rows = tab === 'people' && term ? company.people.filter(person =>
    [person.name, ...person.aliases, ...person.emails.filter(email => company.domains.includes(companyDomain({ email })))]
      .some(value => directoryNameKey(value).includes(term))) : company.people
  return <div className="company-tabs" ref={panel}>
    <div className="company-tab-bar" data-testid="company-tab-bar">
      <div className="note-primary-tabs" role="tablist" aria-label={company.name} onKeyDown={event => {
        if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) return
        event.preventDefault(); event.stopPropagation()
        const next = event.key === 'Home' ? 'meetings' : event.key === 'End' ? 'people' : tab === 'meetings' ? 'people' : 'meetings'
        select(next)
        document.getElementById(id + next)?.focus({ preventScroll: true })
      }}>
        {(['meetings', 'people'] as const).map(key => <button key={key} role="tab" id={id + key} data-testid={'company-tab-' + key}
          aria-selected={tab === key} aria-controls={id + key + '-panel'} tabIndex={tab === key ? 0 : -1} onClick={() => select(key)}>
          <span className="note-tab-label" data-label={labels[key]}>{labels[key]}</span>
          <span className="company-tab-count">{company[key].length}</span>
        </button>)}
      </div>
      {tab === 'meetings' ? search : filter ? <div className="shortcuts-search company-filter">
        <Search size={14} aria-hidden="true" />
        <input autoFocus={!query}
          type="search" maxLength={200} aria-label={t('Filter people')} placeholder={t('Filter people')} value={query}
          onChange={event => { resetList(); setQuery(event.target.value) }}
          onKeyDown={event => { if (event.key === 'Escape' && !event.nativeEvent.isComposing) { event.stopPropagation(); event.preventDefault(); closeFilter() } }} />
        <ActionTooltip><button className="ghost-btn workspace-icon" aria-label={t('Clear search')} onClick={closeFilter}><X size={14} aria-hidden="true" /></button></ActionTooltip>
      </div> : <button className="ghost-btn people-search-meetings" ref={filterButton} aria-label={t('Filter people')}
        data-testid="company-filter-open" onClick={() => setFilter(true)}><Search size={14} aria-hidden="true" /><span>{t('Filter people')}</span></button>}
    </div>
    <div role="tabpanel" id={id + 'meetings-panel'} aria-labelledby={id + 'meetings'} hidden={tab !== 'meetings'}>
      {tab === 'meetings' && children}
    </div>
    <div role="tabpanel" id={id + 'people-panel'} aria-labelledby={id + 'people'} hidden={tab !== 'people'}>
      {tab === 'people' && (rows.length ? people(rows) : <p className="people-empty" role="status">
        {term ? t('Nothing found for “{query}”.', { query: query.trim() }) : t('No people yet')}
      </p>)}
    </div>
  </div>
}
