import { useEffect, useId, useRef, useState, type RefObject } from 'react'
import { Menu } from '@base-ui/react/menu'
import { companyDomain } from '../../../shared/people'
import type { MeetingCard, MeetingSearch } from '../../../shared/types'
import { MAX_ICON_BYTES, companyRoute, personRoute, directoryNameKey, type DirectoryChange, type DirectoryCompany, type DirectoryPerson, type DirectoryResult, type DirectorySnapshot, type PersonDetails, type CompanyDetails, type DirectoryErrorCode, type DeletePreview } from '../../../shared/directory'
import { directoryOrder, mostMeetings } from '../../../shared/directorySort'
import { language, t } from '../../../shared/i18n'
import { dayLabel, useDay } from '../dates'
import { ActionTooltip } from '../components/ActionTooltip'
import { ChevronLeft, Ellipsis, Plus, Search, X } from '../components/Icons'
import { CompanyAvatar, PersonAvatar } from '../components/DirectoryAvatar'
import { DirectorySortMenu } from '../components/DirectorySortMenu'
import { InlineError } from '../components/InlineError'
import { LoadingContent } from '../components/LoadingContent'
import { Modal, ModalClose } from '../components/Modal'
import { ScrollFade } from '../components/ScrollFade'
import { SettingsInfo } from '../components/SettingsKit'
import { toasts } from '../components/TrashToast'
import { CompanyDomains, CompanyTabs } from './CompanyProfile'
import { MeetingListLoading, PastCard } from './Home'
import '../people.css'

type Save = (change: DirectoryChange, onError?: (message: string) => void) => Promise<DirectoryResult | undefined>
const empty: DirectorySnapshot = { people: [], companies: [] }
export function directoryError(code?: DirectoryErrorCode) {
  if (code === 'email-taken') return t('This email belongs to another person. Use Merge with… to combine them.')
  if (code === 'domain-taken') return t('This domain belongs to another company. Choose that company or use Merge with… to combine them.')
  if (code === 'personal-domain') return t('Personal email domains cannot be used for a company.')
  if (code === 'last-domain') return t('Keep at least one domain')
  if (code === 'expired') return t('The Undo period has ended.')
  if (code === 'invalid') return t('Check the name, email or domain and try again.')
  return t("Yogurt couldn't make that change. Try again.")
}
const matches = (query: string, ...values: string[]) => values.some(value => directoryNameKey(value).includes(directoryNameKey(query)))
const defaultMergeKeep = (first: DirectoryPerson | DirectoryCompany, second: DirectoryPerson | DirectoryCompany) => {
  // More meetings wins; on a tie the one with an email, else the page you started from.
  if (first.meetingCount !== second.meetingCount) return second.meetingCount > first.meetingCount ? second.id : first.id
  return 'emails' in first && 'emails' in second && !first.emails.length && second.emails.length ? second.id : first.id
}

export function PeoplePage({ route, go, open, search }: { route: string; go(route: string): void; open(id: string): void; search(request: MeetingSearch): void }) {
  const companyId = route.startsWith('/people/companies/') ? route.slice('/people/companies/'.length) : undefined
  const personId = !companyId && route.startsWith('/people/') && route !== '/people/companies' ? route.slice('/people/'.length) : undefined
  const companies = route === '/people/companies'
  const [loaded, setLoaded] = useState<{ route: string; data: DirectorySnapshot; detail: PersonDetails | CompanyDetails | null }>()
  const [failed, setFailed] = useState(false), [attempt, setAttempt] = useState(0), [query, setQuery] = useState('')
  const [peopleSort, setPeopleSort] = useState(mostMeetings)
  const [companySort, setCompanySort] = useState(mostMeetings)
  const [menu, setMenu] = useState(false), [addingNickname, setAddingNickname] = useState(false)
  const [dialog, setDialog] = useState<'picker' | 'confirm' | 'delete'>(), [targetId, setTargetId] = useState('')
  const [deleting, setDeleting] = useState<DeletePreview>()
  const [keepId, setKeepId] = useState(''), mergeGroupId = useId()
  const [creating, setCreating] = useState(false), [companyName, setCompanyName] = useState('')
  const [busy, setBusy] = useState(false), saving = useRef(false), currentRoute = useRef(route)
  currentRoute.current = route
  const menuButton = useRef<HTMLButtonElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const logoInput = useRef<HTMLInputElement>(null)
  useDay()
  useEffect(() => {
    let active = true, sequence = 0
    setFailed(false)
    const load = async () => {
      const seq = ++sequence
      try {
        const [data, detail] = await Promise.all([window.yogurt.directory.list(), companyId ? window.yogurt.directory.company(companyId) : personId ? window.yogurt.directory.person(personId) : Promise.resolve(null)])
        if (active && seq === sequence) { setLoaded({ route, data, detail }); setFailed(false) }
      } catch { if (active && seq === sequence) setFailed(true) }
    }
    void load()
    const off = window.yogurt.meetings.onChange(() => void load())
    const offLogo = window.yogurt.directory.onLogo?.((id, picture) => {
      setLoaded(l => !l ? l : { ...l, data: { ...l.data, companies: l.data.companies.map(c => c.id === id ? { ...c, picture } : c) },
        detail: l.detail?.id === id ? { ...l.detail, picture } : l.detail })
    })
    return () => { active = false; off(); offLogo?.() }
  }, [route, attempt])
  useEffect(() => { setDialog(undefined); setAddingNickname(false); setMenu(false) }, [personId, companyId])
  useEffect(() => { if ((personId || companyId) && loaded?.route === route) heading.current?.focus({ preventScroll: true }) }, [personId, companyId, loaded?.route])
  const save: Save = async (change, onError = title => { toasts.add({ type: 'error', title }) }) => {
    if (saving.current) return undefined
    saving.current = true; setBusy(true)
    try {
      const result = await window.yogurt.directory.change(change)
      if (!result.ok) { onError(directoryError(result.error)); return undefined }
      if (!result.value.preview || result.value.undo) setAttempt(value => value + 1)
      return result.value
    } catch { onError(directoryError()); return undefined }
    finally { saving.current = false; setBusy(false) }
  }
  const data = loaded?.data ?? empty, pending = !failed && (!loaded || !!(personId || companyId) && loaded.route !== route)
  const detail = loaded?.route === route ? loaded.detail : null
  const person = personId ? detail as PersonDetails | null : null, company = companyId ? detail as CompanyDetails | null : null
  const entity = company ?? person
  const byCompany = new Map(data.companies.map(c => [c.id, c]))
  const linked = person?.companyIds.flatMap(id => byCompany.get(id) ?? []) ?? []
  const aliases = person?.aliases.filter(name => directoryNameKey(name) !== directoryNameKey(person.name)) ?? []
  const target = (company ? data.companies : data.people).find(value => value.id === targetId && value.id !== entity?.id)
  const kept = keepId === entity?.id ? entity : keepId === target?.id ? target : undefined
  const merged = kept === entity ? target : entity
  const rows = route === '/people' ? data.people.filter(p => p.listed && matches(query, p.name, ...p.emails, ...p.aliases, ...p.companyIds.map(id => byCompany.get(id)?.name ?? '')))
    .sort(directoryOrder(peopleSort, language())) : []
  const companyRows = companies ? data.companies.filter(c => matches(query, c.name, ...c.domains))
    .sort(directoryOrder(companySort, language())) : []
  const retry = () => setAttempt(value => value + 1)
  const closeDialog = () => { if (!saving.current) { setDialog(undefined); menuButton.current?.focus({ preventScroll: true }) } }
  const merge = async () => {
    if (!entity || !target || !kept || !merged) return
    const fromRoute = route, kind = company ? 'company' : 'person', destination = company ? companyRoute : personRoute
    const result = await save({ action: company ? 'merge_companies' : 'merge_people', source: entity.id, target: target.id, keep: kept.id, preview: false })
    if (!result?.undo) return
    const token = result.undo.token
    toasts.close('directory-merge')
    toasts.add({ id: 'directory-merge', type: 'success', title: t('{source} merged into {target}', { source: merged.name, target: kept.name }), timeout: Math.max(1, result.undo.expiresAt - Date.now()),
      data: { testId: kind === 'company' ? 'company-merge-toast' : 'people-merge-toast', actionTestId: kind === 'company' ? 'company-merge-undo' : 'people-merge-undo' },
      actionProps: { children: t('Undo'), onClick: async () => {
        if (await save({ action: 'undo_merge', token })) { toasts.close('directory-merge'); go(destination(entity.id)) }
      } },
    })
    setDialog(undefined)
    if (currentRoute.current === fromRoute) go(destination(result.id ?? kept.id))
  }
  const editLogo = async (file: File | null) => {
    if (saving.current || !company) return
    saving.current = true; setBusy(true)
    try {
      if ((file && file.size > MAX_ICON_BYTES) ||
        !await window.yogurt.directory.setLogo(company.id, file ? new Uint8Array(await file.arrayBuffer()) : null)) {
        toasts.add({ type: 'error', title: file ? t('Choose a PNG, JPEG, WebP or ICO image up to 256 KB and 1024 × 1024 pixels.') : directoryError() })
      }
    } catch { toasts.add({ type: 'error', title: directoryError() }) }
    finally { saving.current = false; setBusy(false) }
  }
  const previewDelete = async () => {
    if (!entity || person?.isMe) return
    const fromRoute = route
    const result = await save({ action: company ? 'delete_company' : 'delete_person', id: entity.id, preview: true })
    if (result?.preview && 'id' in result.preview && currentRoute.current === fromRoute) { setDeleting(result.preview); setDialog('delete') }
  }
  const remove = async () => {
    if (!entity || !deleting || entity.id !== deleting.id || person?.isMe) return
    const fromRoute = route, destination = company ? companyRoute : personRoute
    const result = await save({ action: company ? 'delete_company' : 'delete_person', id: entity.id, preview: false })
    if (!result?.undo) return
    const token = result.undo.token
    toasts.close('directory-merge')
    toasts.add({ id: 'directory-merge', type: 'success', title: t('{name} deleted', { name: deleting.name }), timeout: Math.max(1, result.undo.expiresAt - Date.now()),
      data: { testId: company ? 'company-delete-toast' : 'people-delete-toast', actionTestId: company ? 'company-delete-undo' : 'people-delete-undo' },
      actionProps: { children: t('Undo'), onClick: async () => {
        if (await save({ action: 'undo_merge', token })) { toasts.close('directory-merge'); go(destination(entity.id)) }
      } },
    })
    setDialog(undefined)
    if (currentRoute.current === fromRoute) go(company ? '/people/companies' : '/people')
  }
  const title = entity && <EntityTitle key={entity.id} name={entity.name} save={name => save({ action: company ? 'rename_company' : 'rename_person', id: entity.id, name })} heading={heading} />
  const meetings = detail && <PersonMeetings cards={detail.meetings} me={data.people.find(p => p.isMe)?.name ?? ''} open={open} />
  const searchMeetings = entity && <button type="button" className="ghost-btn people-search-meetings" data-testid="profile-search-meetings"
    aria-label={t('Search meetings')} onClick={() => search(company ? { text: '', companies: [company.id] }
      : { text: '', people: [{ personId: person!.id, name: person!.name, email: person!.emails[0] ?? null }] })}>
    <Search size={13} aria-hidden="true" /><span>{t('Search meetings')}</span>
  </button>
  return <div className="native-folder people-page" data-testid="people-page" aria-busy={busy || pending}>
    <div className="native-library">
      {(personId || companyId) && <div><button className="people-back ghost-btn" onClick={() => go(companyId ? '/people/companies' : '/people')}><ChevronLeft size={14} className="rtl:-scale-x-100" aria-hidden="true" />{companyId ? t('Companies') : t('People')}</button></div>}
      {failed ? <InlineError testId="people-list-error" retry={retry} /> : pending ? <LoadingContent pending testId="people-list-loading" skeleton={<PeopleLoading />} /> : (personId || companyId) && !entity ? <>
        <h1 ref={heading} tabIndex={-1}>{companyId ? t('Company not found') : t('Person not found')}</h1>
        <p className="people-empty">{t('Go back to the directory to find it.')}</p>
      </> : entity ? <>
        <div className="library-page-heading">
          <div className="folder-heading">
            {company ? <>
              <CompanyAvatar company={company} size={36} />
              <div className="company-identity">
                {title}
                <CompanyDomains key={company.id} company={company} save={save} busy={busy} />
              </div>
            </> : <><PersonAvatar person={person!} />{title}</>}
            {person?.isMe && <span className="people-you">{t('You')}</span>}
          </div>
          <Menu.Root modal={false} open={menu} onOpenChange={setMenu}>
            <ActionTooltip><Menu.Trigger ref={menuButton} className="ghost-btn workspace-icon ask-menu-trigger" aria-label={t('More')} data-testid={company ? 'company-menu' : 'person-menu'}><Ellipsis size={17} aria-hidden="true" /></Menu.Trigger></ActionTooltip>
            <Menu.Portal><Menu.Positioner side="bottom" align="end" sideOffset={6} className="ask-menu-positioner">
              <Menu.Popup className="menu-entry ask-actions-menu" aria-label={t('More')} finalFocus={dialog || addingNickname ? false : menuButton}>
                {person && <Menu.Item data-testid="person-add-nickname" onClick={() => setAddingNickname(true)}>{t('Add nickname')}</Menu.Item>}
                <Menu.Item onClick={() => setDialog('picker')}>{t('Merge with…')}</Menu.Item>
                {company && <Menu.Item disabled={busy} data-testid="company-logo-upload" onClick={() => logoInput.current?.click()}>
                  {company.picture ? t('Replace logo…') : t('Upload logo…')}
                </Menu.Item>}
                {company?.picture && <Menu.Item disabled={busy} data-testid="company-logo-remove" onClick={() => editLogo(null)}>{t('Remove logo')}</Menu.Item>}
                {!person?.isMe && <Menu.Item disabled={busy} className="text-danger" onClick={() => void previewDelete()}>{t('Delete')}</Menu.Item>}
              </Menu.Popup>
            </Menu.Positioner></Menu.Portal>
          </Menu.Root>
        </div>
        {person && <div className="people-properties" key={person.id}>
          <Values values={person.emails} kind="email" save={save} id={person.id} companies={linked} go={go} />
          {(aliases.length > 0 || addingNickname) && <Values values={aliases} kind="alias" save={save} id={person.id}
            editing={addingNickname} onDone={() => { setAddingNickname(false); menuButton.current?.focus({ preventScroll: true }) }} />}
        </div>}
        {company ? <>
          <input hidden type="file" key={company.id} ref={logoInput} accept=".png,.jpg,.jpeg,.webp,.ico" data-testid="company-logo-input"
            onChange={event => {
              const file = event.currentTarget.files?.[0]
              event.currentTarget.value = ''
              if (file) return editLogo(file)
            }} />
          <CompanyTabs key={company.id} company={company} search={searchMeetings}
            people={rows => <PeopleRows rows={rows} company={company} go={go} />}>
            {meetings}
          </CompanyTabs>
        </> : <section aria-labelledby="person-meetings-heading" className="people-meetings">
          <div className="people-meeting-heading">
            <h2 id="person-meetings-heading" className="settings-section-heading">{t('Meetings')}</h2>
            {searchMeetings}
          </div>
          {meetings}
        </section>}
      </> : <>
        <div className="library-page-heading"><h1 id="people-directory-heading" ref={heading} tabIndex={-1}>{companies ? t('Companies') : t('People')}</h1>
          {companies && <button className="workspace-button" onClick={() => { setCompanyName(''); setCreating(true) }}>{t('Add company')}</button>}
        </div>
        <div className="directory-controls">
          <label className="shortcuts-search people-filter"><Search size={16} aria-hidden="true" /><input type="search" maxLength={200} aria-label={companies ? t('Filter companies') : t('Filter people')} placeholder={companies ? t('Filter companies') : t('Filter people')} value={query} onChange={event => setQuery(event.target.value)} /></label>
          <DirectorySortMenu companies={companies} sort={companies ? companySort : peopleSort} onChange={companies ? setCompanySort : setPeopleSort} />
        </div>
        <section aria-labelledby="people-directory-heading">
          {(companies ? companyRows.length : rows.length) ? companies ? <ul className="people-directory" aria-label={t('Companies')}>
            {companyRows.map(company => <li key={company.id}><button className="people-directory-row people-company-row" onClick={() => go(companyRoute(company.id))}>
              <CompanyAvatar company={company} /><span className="people-company-copy"><span className="people-row-name" dir="auto">{company.name}</span><span className="people-row-company" dir="ltr">{company.domains.join(', ')}</span></span>
              <span className="people-company-count">{t('{count} people', { count: company.peopleCount })}</span><span className="people-row-count">{t('{count} meetings', { count: company.meetingCount })}</span><LastMet at={company.lastMet} />
            </button></li>)}
          </ul> : <PeopleRows rows={rows} companies={byCompany} go={go} /> : <div className="people-empty" role="status"><p>{query.trim() ? t('Nothing found for “{query}”.', { query: query.trim() }) : companies ? t('No companies yet') : t('No people yet')}</p>
            {query && <button className="workspace-button" onClick={() => setQuery('')}>{t('Clear search')}</button>}</div>}
        </section>
      </>}
    </div>
    {entity && dialog === 'picker' && <MergePicker entity={entity} companies={!!company} data={data} onCancel={closeDialog} onChoose={async id => {
      const selected = (company ? data.companies : data.people).find(value => value.id === id)
      if (!selected) return
      const keep = defaultMergeKeep(entity, selected), fromRoute = route
      if (await save({ action: company ? 'merge_companies' : 'merge_people', source: entity.id, target: id, keep, preview: true }) && currentRoute.current === fromRoute) { setTargetId(id); setKeepId(keep); setDialog('confirm') }
    }} />}
    {entity && target && kept && merged && dialog === 'confirm' && <Modal key="confirm" testId={company ? 'company-merge-confirm' : 'people-merge-confirm'} className="people-merge-confirm" role="alertdialog" onCancel={closeDialog} busy={busy} title={t('Merge with…')}>
      <fieldset className="people-merge-main" role="radiogroup" disabled={busy} aria-labelledby={`${mergeGroupId}-label`} aria-describedby={`${mergeGroupId}-description`}>
        <legend id={`${mergeGroupId}-label`}>{t('Keep as the main one')}</legend>
        <div className="people-merge-main-options">{[entity, target].map(choice => <label key={choice.id} className="people-merge-choice people-merge-main-choice">
          <input type="radio" name={mergeGroupId} value={choice.id} checked={keepId === choice.id} onChange={() => setKeepId(choice.id)} />
          <span className="people-company-copy">
            <span className="people-row-name" dir="auto">{choice.name}</span>
            <span className="people-merge-email" dir={('emails' in choice ? choice.emails[0] : choice.domains[0]) ? 'ltr' : undefined}>{'emails' in choice ? choice.emails[0] ?? t('No email addresses') : choice.domains[0] ?? t('No domains yet')}</span>
            <span className="people-merge-email">{t('{count} meetings', { count: choice.meetingCount })}</span>
          </span>
        </label>)}</div>
      </fieldset>
      <p id={`${mergeGroupId}-description`} className="people-merge-description" role="status" aria-atomic="true">{company
        ? t('Domains, people and meetings move to {target}. Shared meetings are counted once.', { target: kept.name })
        : t('{source} will be recognized as {target} from now on. Emails and meetings move to {target}.', { source: merged.name, target: kept.name })}</p>
      <div className="modal-actions"><button disabled={busy} className="modal-button primary" onClick={() => void merge()}>{t('Merge')}</button><ModalClose disabled={busy} data-dialog-cancel className="workspace-button">{t('Cancel')}</ModalClose></div>
    </Modal>}
    {entity && deleting && entity.id === deleting.id && dialog === 'delete' && <Modal key="delete" testId={company ? 'company-delete-confirm' : 'people-delete-confirm'} role="alertdialog" onCancel={closeDialog} busy={busy}
      title={company ? t('Delete {name}?', { name: deleting.name }) : t('Remove {name} from People and {count} meetings?', { name: deleting.name, count: deleting.meetings.length })}
      description={company ? t('People keep their meetings and are removed from this company.') : t("Transcripts and notes aren't changed.")}>
      <div className="modal-actions"><button disabled={busy} className="modal-button danger" onClick={() => void remove()}>{t('Delete')}</button><ModalClose disabled={busy} data-dialog-cancel className="workspace-button">{t('Cancel')}</ModalClose></div>
    </Modal>}
    {creating && <Modal title={t('Add company')} onCancel={() => { if (!busy) setCreating(false) }}>
      <form onSubmit={async event => { event.preventDefault(); const result = await save({ action: 'create_company', name: companyName }); if (result?.id) { setCreating(false); go(companyRoute(result.id)) } }}>
        <input data-dialog-focus aria-label={t('Name')} value={companyName} maxLength={200} onChange={e => setCompanyName(e.target.value)} className="h-8 w-full rounded-md border border-line bg-card px-2.5" />
        <div className="modal-actions"><button disabled={busy || !companyName.trim()} className="modal-button primary" type="submit">{t('Add')}</button><ModalClose disabled={busy} className="workspace-button">{t('Cancel')}</ModalClose></div>
      </form>
    </Modal>}
  </div>
}
function LastMet({ at }: { at: number | null }) {
  return <span className="people-row-date">{at == null ? t('Not met yet') : <><span className="sr-only">{t('Last met')} </span><time dateTime={new Date(at).toISOString()}>{dayLabel(at)}</time></>}</span>
}
function PeopleRows({ rows, companies, company, go }: {
  rows: DirectoryPerson[]; companies?: Map<string, DirectoryCompany>; company?: DirectoryCompany; go(route: string): void
}) {
  return <ul className={company ? 'people-directory company-members' : 'people-directory'} aria-label={t('People')}>{rows.map(person => {
    const email = company && person.emails.find(email => company.domains.includes(companyDomain({ email })))
    return <li key={person.id}><button className="people-directory-row" onClick={() => go(personRoute(person.id))}>
      <PersonAvatar person={person} /><span className="people-row-name"><span dir="auto">{person.name}</span>{person.isMe && <span className="people-you">{t('You')}</span>}</span>
      {company ? <span className="company-member-email" dir="ltr" title={email}>{email}</span> :
        <span className="people-row-company people-company-summary" dir="auto">{person.companyIds.flatMap(id => companies?.get(id) ?? []).map(c => <span className="people-company-inline" key={c.id}><CompanyAvatar company={c} size={20} /><span>{c.name}</span></span>)}</span>}
      <span className="people-row-count">{t('{count} meetings', { count: person.meetingCount })}</span><LastMet at={person.lastMet} />
    </button></li>
  })}</ul>
}
function EntityTitle({ name, save, heading }: { name: string; save(name: string): Promise<unknown>; heading: RefObject<HTMLHeadingElement | null> }) {
  const [editing, setEditing] = useState(false), [draft, setDraft] = useState(name), [busy, setBusy] = useState(false)
  const cancelled = useRef(false), submitting = useRef(false), button = useRef<HTMLButtonElement>(null)
  const finish = async (shouldSave: boolean, focus = true) => {
    if (submitting.current) return
    if (shouldSave && !cancelled.current && draft.trim() && draft.trim() !== name) {
      submitting.current = true; setBusy(true)
      const result = await save(draft.trim())
      submitting.current = false; setBusy(false)
      if (!result) return
    }
    setEditing(false)
    if (focus) requestAnimationFrame(() => button.current?.focus({ preventScroll: true }))
  }
  return <h1 ref={heading} tabIndex={-1} className="people-title">{editing ? <input autoFocus disabled={busy} aria-label={t('Name')} value={draft} maxLength={200}
    onFocus={event => event.currentTarget.select()} onChange={event => setDraft(event.target.value)} onBlur={() => void finish(true, false)} onKeyDown={event => {
      if (event.nativeEvent.isComposing) return
      if (event.key === 'Enter') { event.preventDefault(); void finish(true) }
      else if (event.key === 'Escape') { event.preventDefault(); cancelled.current = true; void finish(false) }
    }} className="-mx-1 w-full rounded-lg bg-transparent px-1 outline-none ring-1 ring-line focus-visible:ring-accent" /> : <button ref={button} className="note-title-btn -mx-1 max-w-full break-words rounded-lg px-1 text-start" title={t('Rename')}
      onClick={() => { cancelled.current = false; setDraft(name); setEditing(true) }}>{name}</button>}</h1>
}
function Values({ values, kind, save, id, companies = [], go, editing, onDone }: {
  values: string[]; kind: 'email' | 'alias'; save: Save; id: string
  companies?: DirectoryCompany[]; go?: (route: string) => void; editing?: boolean; onDone?: () => void
}) {
  const [adding, setAdding] = useState(false), [draft, setDraft] = useState(''), [busy, setBusy] = useState(false)
  const add = useRef<HTMLButtonElement>(null), input = useRef<HTMLInputElement>(null), headingId = useId()
  const nicknameHint = kind === 'alias' ? headingId + '-hint' : undefined
  const returnToAdd = useRef(false)
  useEffect(() => {
    if (!returnToAdd.current || adding || busy || !add.current) return
    returnToAdd.current = false
    add.current.focus({ preventScroll: true })
  }, [adding, busy, values.length])
  const title = kind === 'email' ? t('Emails') : t('Nicknames')
  const label = kind === 'email' ? t('Email address') : t('Nickname')
  const change = (value: string, remove: boolean): DirectoryChange => kind === 'email' ? { action: remove ? 'remove_person_email' : 'add_person_email', id, email: value }
    : { action: remove ? 'remove_person_alias' : 'add_person_alias', id, alias: value }
  const done = () => {
    setAdding(false); setDraft('')
    if (onDone) onDone()
    else returnToAdd.current = true
  }
  const remove = async (value: string) => {
    setBusy(true); const result = await save(change(value, true)); setBusy(false)
    if (!result) return
    if (kind === 'alias' && values.length === 1) onDone?.()
    else returnToAdd.current = true
    if (kind === 'email') {
      const toast = toasts.add({ type: 'success', title: t('Email removed'), timeout: 8000,
        actionProps: { children: t('Undo'), onClick: async () => { if (await save(change(value, false))) toasts.close(toast) } } })
    }
  }
  const addLabel = t('Add email')
  const addButton = <ActionTooltip><button ref={add} type="button" data-testid="person-add-email"
    className="ghost-btn people-add-email" aria-label={addLabel} disabled={busy} onClick={() => {
      setAdding(true); requestAnimationFrame(() => input.current?.focus())
    }}>
    <Plus size={14} aria-hidden="true" />{!values.length && addLabel}
  </button></ActionTooltip>
  const companyLink = (company: DirectoryCompany) => <button type="button" key={company.id} className="people-company-link" data-testid="person-company"
    onClick={() => go?.(companyRoute(company.id))}><CompanyAvatar company={company} size={16} /><span dir="auto">{company.name}</span></button>
  const domains = kind === 'email' ? values.map(email => companyDomain({ email })) : []
  // Keep older manual links visible even when no address matches them.
  const unpaired = companies.filter(c => !c.domains.some(domain => domains.includes(domain)))
  return <section aria-labelledby={headingId} className="people-property">
    <div className="people-property-heading">
      <h2 id={headingId} className="people-property-label">{title}</h2>
      {kind === 'email' && values.length > 0 && addButton}
      {nicknameHint && <SettingsInfo id={nicknameHint}>{t('Search by nickname, like “Sam” for “Samantha”. If an attendee has no email, Yogurt only uses nicknames that match one person.')}</SettingsInfo>}
    </div>
    <div className="people-property-values">
      {!!values.length && <ul>{values.map((value, index) => {
        const company = companies.find(c => c.domains.includes(domains[index]))
        return <li key={value} className="people-property-value">
          <span className="people-property-text" dir={kind === 'alias' ? 'auto' : 'ltr'}>{value}</span>
          {company && companyLink(company)}
          <ActionTooltip><button type="button" disabled={busy} className="ghost-btn workspace-icon people-remove-value"
            aria-label={t('Remove {name}', { name: value })} onClick={() => remove(value)}><X size={14} aria-hidden="true" /></button></ActionTooltip>
        </li>
      })}</ul>}
      {kind === 'email' && !values.length && !adding && addButton}
      {(adding || editing) && <form className="people-email-form" onSubmit={async event => {
        event.preventDefault(); if (busy || !draft.trim()) return
        setBusy(true); const result = await save(change(draft, false)); setBusy(false)
        if (result) done(); else input.current?.focus()
      }} onKeyDown={event => { if (event.key === 'Escape' && !event.nativeEvent.isComposing && !busy) { event.preventDefault(); done() } }}>
        <div className="people-email-controls"><input ref={input} autoFocus type={kind === 'email' ? 'email' : 'text'} value={draft} aria-label={label} aria-describedby={nicknameHint} placeholder={label} maxLength={kind === 'email' ? 254 : 200} autoComplete="off" spellCheck={false} dir={kind === 'alias' ? 'auto' : 'ltr'}
          onChange={event => setDraft(event.target.value)} className="h-8 min-w-0 flex-1 rounded-md border border-line bg-card px-2.5 text-[13px]" />
          <button disabled={busy || !draft.trim()} className="workspace-button" type="submit">{t('Add')}</button><button disabled={busy} className="workspace-button" type="button" onClick={done}>{t('Cancel')}</button>
        </div>
      </form>}
    </div>
    {!!unpaired.length && <><h2 className="people-property-label">{t('Companies')}</h2><div className="people-unpaired">{unpaired.map(companyLink)}</div></>}
  </section>
}
function PersonMeetings({ cards, me, open }: { cards: MeetingCard[]; me: string; open(id: string): void }) {
  if (!cards.length) return <p className="people-empty">{t('No meetings yet')}</p>
  return <ul className="native-meeting-day profile-meetings">{cards.map(card => <li key={card.id} className="native-meeting-row"><PastCard c={card} me={me} onOpen={open} showFolders={false} showDate /></li>)}</ul>
}
function MergePicker({ entity, companies, data, onChoose, onCancel }: { entity: DirectoryPerson | DirectoryCompany; companies: boolean; data: DirectorySnapshot; onChoose(id: string): Promise<void>; onCancel(): void }) {
  const [query, setQuery] = useState(''), [busy, setBusy] = useState(false)
  const rows = companies ? data.companies.filter(c => matches(query, c.name, ...c.domains)).map(c => ({ id: c.id, name: c.name, detail: c.domains.join(', '), isMe: false, avatar: <CompanyAvatar company={c} /> })) :
    data.people.filter(p => matches(query, p.name, ...p.emails, ...p.aliases)).map(p => ({ id: p.id, name: p.name, detail: p.emails[0] ?? '', isMe: p.isMe, avatar: <PersonAvatar person={p} /> }))
  const choices = rows.filter(row => row.id !== entity.id)
  return <Modal testId={companies ? 'company-merge-picker' : 'people-merge-picker'} className="people-merge-picker" title={t('Merge {name} with…', { name: entity.name })} onCancel={onCancel}>
    <label className="shortcuts-search"><Search size={16} aria-hidden="true" /><input data-dialog-focus type="search" maxLength={200} value={query} aria-label={companies ? t('Search companies') : t('Search people')} placeholder={companies ? t('Search companies') : t('Search people')} onChange={event => setQuery(event.target.value)} /></label>
    <ScrollFade><ul className="people-merge-choices" aria-label={companies ? t('Companies') : t('People')}>
      {choices.length ? choices.map(row => <li key={row.id}><button disabled={busy} className="people-merge-choice" onClick={async () => { setBusy(true); await onChoose(row.id); setBusy(false) }}>{row.avatar}
        <span className="min-w-0 flex-1"><span className="people-row-name"><span dir="auto">{row.name}</span>{row.isMe && <span className="people-you">{t('You')}</span>}</span><span className="people-merge-email" dir="auto">{row.detail}</span></span>
      </button></li>) : <li className="people-empty" role="status">{t('Nothing found for “{query}”.', { query: query.trim() })}</li>}
    </ul></ScrollFade><div className="modal-actions"><ModalClose disabled={busy} className="workspace-button">{t('Cancel')}</ModalClose></div>
  </Modal>
}
function PeopleLoading() {
  return <div aria-hidden="true">{Array.from({ length: 6 }, (_, index) => <div className="people-directory-row" key={index}><span className="person-initials loading-bar" /><span className="loading-bar" style={{ width: index % 2 ? 92 : 115 }} /><span className="loading-bar" style={{ width: 65 }} /></div>)}<MeetingListLoading grouped={false} showFolders={false} /></div>
}
