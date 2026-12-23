import { Popover } from '@base-ui/react/popover'
import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { LogoStatus } from '../../../shared/directory'
import { t } from '../../../shared/i18n'
import { CompanyAvatar } from './DirectoryAvatar'
import { ChevronDown, Search } from './Icons'
import { InlineError } from './InlineError'
import { toasts } from './TrashToast'

// Keep the first visible company in place when a check adds rows above it.
function rememberRow(list: HTMLDivElement | null) {
  if (!list?.scrollTop) return
  const scroll = list.scrollTop
  let pinned = 0
  for (const group of list.querySelectorAll('ul')) {
    pinned += (group.previousElementSibling as HTMLElement).offsetHeight
    if (group.offsetTop + group.offsetHeight <= scroll + pinned) continue
    for (const row of group.querySelectorAll('li')) {
      const y = row.offsetTop
      if (y + row.offsetHeight <= scroll + pinned) continue
      return () => {
        if (list.scrollTop === scroll && row.isConnected) list.scrollTop += row.offsetTop - y
      }
    }
  }
}

// A sticky heading can be above or below its normal position in the list.
function updateDirections(list: HTMLDivElement) {
  for (const header of list.querySelectorAll<HTMLElement>('.logo-results-header')) {
    const rows = header.nextElementSibling as HTMLElement
    const shift = header.offsetTop + header.offsetHeight - rows.offsetTop
    const direction = shift > 0 ? 'up' : shift < 0 ? 'down' : ''
    if (header.dataset.direction !== direction) header.dataset.direction = direction
  }
}

export function CompanyLogoStatus() {
  const [status, setStatus] = useState<LogoStatus>()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [revision, setRevision] = useState(0)
  const [failed, setFailed] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null), input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null), restore = useRef<(() => void) | undefined>(undefined)
  const groupId = useId()
  // Make room once in short windows. Filtering and progress must never move the search field.
  useLayoutEffect(() => {
    const button = trigger.current
    const scroll = button?.closest('.settings-scroll')
    if (!open || !button || !scroll) return
    const resize = new ResizeObserver(() => button.scrollIntoView({
      block: 'nearest', container: 'nearest',
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    } as ScrollIntoViewOptions))
    resize.observe(scroll)
    return () => resize.disconnect()
  }, [open])
  useLayoutEffect(() => {
    restore.current?.()
    restore.current = undefined
    const el = list.current
    if (!open || !el) return
    const resize = new ResizeObserver(() => {
      // Even a one-company last group needs room to scroll up to its heading.
      const headers = el.querySelectorAll<HTMLElement>('.logo-results-header')
      const room = headers.length && el.scrollHeight > el.clientHeight
        ? el.clientHeight - headers[0].offsetHeight * headers.length : 0
      el.style.setProperty('--logo-room', Math.max(0, room) + 'px')
      updateDirections(el)
    })
    resize.observe(el)
    updateDirections(el)
    return () => resize.disconnect()
  }, [open, status, query])
  const reload = () => setRevision(value => value + 1)
  useEffect(() => {
    let stopped = false, timer: ReturnType<typeof setTimeout>
    const read = async () => {
      const result = await window.yogurt.directory.logoStatus(open).catch(() => undefined)
      if (stopped) return
      setFailed(!result)
      if (result) {
        restore.current = rememberRow(list.current)
        setStatus(result)
      }
      timer = setTimeout(read, result?.active.length ? 1000 : 10000)
    }
    void read()
    return () => { stopped = true; clearTimeout(timer) }
  }, [revision, open])
  if (failed && !status) return <InlineError retry={reload} testId="company-logos-read-error" />
  if (!status?.total) return null
  const { checked, total, found, active, missing, available, companies } = status
  const summary = checked === total ? t('{found} of {total} with logos', { found, total })
    : t('{checked} of {total} checked · {found} with logos', { checked, total, found })
  const retry = async () => {
    try {
      await window.yogurt.directory.retryLogos()
      if (list.current) list.current.scrollTop = 0
      reload()
    }
    catch { toasts.add({ type: 'error', title: t("Yogurt couldn't make that change. Try again.") }) }
  }
  const term = query.trim().toLocaleLowerCase()
  const checking = new Set(active)
  const listed = new Set([...active, ...available, ...missing])
  const groups = !open ? [] : [
    { id: 'checking', label: t('Checking now'), domains: active },
    { id: 'found', label: t('Logo found'), domains: available.filter(domain => !checking.has(domain)) },
    { id: 'missing', label: t('No logo found'), domains: missing },
    { id: 'waiting', label: t('Waiting'), domains: Object.keys(companies ?? {}).filter(domain => !listed.has(domain)).sort() },
  ].map(({ id, label, domains }) => ({ id, label, rows: domains.filter(domain =>
    !term || domain.includes(term) || companies?.[domain]?.name.toLocaleLowerCase().includes(term)) })).filter(group => group.rows.length)
  return <Popover.Root open={open} onOpenChange={next => { setOpen(next); setQuery('') }}>
    <Popover.Trigger type="button" ref={trigger} className="logo-progress" data-testid="company-logos-progress">
      {checked < total && <progress value={checked} max={total} aria-hidden="true" />}
      <span>{summary}</span><ChevronDown size={14} aria-hidden="true" />
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Positioner side="bottom" align="start" sideOffset={6} collisionPadding={12}
        collisionAvoidance={{ side: 'none', align: 'shift' }} positionMethod="fixed" className="settings-select-positioner">
        <Popover.Popup initialFocus={input} finalFocus={trigger} className="settings-dropdown-popup logo-results"
          aria-label={t('Company logos')} data-testid={open ? 'company-logos-results' : undefined}>
          <label className="shortcuts-search logo-results-search">
            <Search size={15} aria-hidden="true" />
            <input type="search" maxLength={253} ref={input} value={query} aria-label={t('Filter companies')} placeholder={t('Filter companies')}
              data-testid="company-logos-filter" onChange={e => setQuery(e.target.value)} />
          </label>
          <div key={term} ref={list} data-testid="company-logos-list" className="logo-results-list" onScroll={e => updateDirections(e.currentTarget)} tabIndex={0} role="region" aria-label={t('Results')}>
            {failed && <InlineError retry={reload} testId="company-logos-read-error" />}
            {groups.map(({ id, label, rows }, index) => <Fragment key={id}>
              <div className="logo-results-header" style={{
                insetBlockStart: `calc(${index} * var(--logo-heading))`,
                insetBlockEnd: `calc(${groups.length - index - 1} * var(--logo-heading))`,
              }}>
                <h3><button type="button" data-testid={`company-logos-jump-${id}`} aria-controls={`${groupId}-${id}`}
                  onClick={event => {
                    const header = event.currentTarget.closest<HTMLElement>('.logo-results-header')!
                    const target = header.nextElementSibling as HTMLElement
                    if (list.current) list.current.scrollTop = target.offsetTop - (index + 1) * header.offsetHeight
                  }}>
                  <span title={label}>{label}</span><span className="logo-group-count">{rows.length}</span>
                  <ChevronDown size={13} aria-hidden="true" />
                </button></h3>
                {id === 'missing' && !term && checked === total && <button type="button" className="ghost-btn logo-results-retry"
                  data-testid="company-logos-retry" onClick={retry}>{t('Retry')}</button>}
              </div>
              <ul id={`${groupId}-${id}`} aria-label={label}>{rows.map(domain => {
                const company = companies?.[domain] ?? { name: domain, picture: null }
                return <li key={domain}>
                  <CompanyAvatar company={company} domain={domain} size={22} />
                  {company.name !== domain && <span dir="auto">{company.name}</span>}
                  <bdi dir="ltr">{domain}</bdi>
                </li>
              })}</ul>
            </Fragment>)}
            {!groups.length && <p role="status">{term ? t('No matches') : t('Checking now')}</p>}
          </div>
        </Popover.Popup>
      </Popover.Positioner>
    </Popover.Portal>
  </Popover.Root>
}
