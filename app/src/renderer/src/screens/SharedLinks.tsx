import { useEffect, useRef, useState } from 'react'
import { Search, X } from '../components/Icons'
import { ShareDialog, shareDate } from '../components/ShareDialog'
import { InlineError } from '../components/InlineError'
import { LoadingContent } from '../components/LoadingContent'
import { MeetingListLoading } from './Home'
import { useScrollMemory } from '../useScrollMemory'
import { installSharedLinkHover } from '../sharedLinkHover'
import { osWords } from '../keys'
import { t } from '../../../shared/i18n'
import type { SharedLink } from '../../../shared/sharing'

const PAGE_SIZE = 24

export function SharedLinks() {
  const [records, setRecords] = useState<SharedLink[]>(), [failed, setFailed] = useState(false)
  const [scope, setScope] = useState<'open' | 'ended'>('open'), [query, setQuery] = useState(''), [requested, setPage] = useState(0)
  const [manage, setManage] = useState<string>(), sequence = useRef(0)
  const scroll = useScrollMemory<HTMLDivElement>('shared-links', !!records), search = useRef<HTMLInputElement>(null)
  const returnFocus = useRef<HTMLElement | null>(null), rowIndex = useRef(0)
  const reload = () => {
    const version = ++sequence.current
    void window.yogurt.share.list().then(rows => { if (sequence.current === version) { setRecords(rows); setFailed(false) } }, () => { if (sequence.current === version) setFailed(true) })
  }
  useEffect(() => {
    reload()
    const off = window.yogurt.share.onChange(reload), meetings = window.yogurt.meetings.onChange(reload), timer = setInterval(reload, 30_000)
    return () => { sequence.current++; off(); meetings(); clearInterval(timer) }
  }, [])
  const open = records?.filter(row => row.status === 'live') ?? [], ended = records?.filter(row => row.status !== 'live') ?? []
  const matching = (scope === 'open' ? open : ended).filter(row => row.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
    .sort((a, b) => (b.endedAt ?? b.createdAt) - (a.endedAt ?? a.createdAt))
  const last = Math.max(0, Math.ceil(matching.length / PAGE_SIZE) - 1), page = Math.min(requested, last)
  const rows = matching.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)
  const changePage = (page: number) => { setPage(page); scroll.current?.scrollTo({ top: 0 }) }
  const changeScope = (next: 'open' | 'ended') => { setScope(next); changePage(0) }
  const pager = (bottom = false) => last > 0 && <div className="search-page-controls links-page-buttons" aria-label={bottom ? t('Bottom pagination') : t('Pagination')}>
    <button className="workspace-button" disabled={!page} onClick={() => changePage(page - 1)}>{t('Previous page')}</button>
    <button className="workspace-button" disabled={page === last} onClick={() => changePage(page + 1)}>{t('Next page')}</button>
  </div>
  const content = (row: SharedLink) => <><span className="meeting-content"><span className="meeting-description">
    <strong>{row.title}</strong><span>{t('Shared {date} · {parts}', { date: shareDate(row.createdAt), parts: row.transcript ? t('Summary and transcript') : t('Summary') })}</span>
    {row.meetingDeleted && <span className={row.status === 'live' ? 'link-attention' : ''}>{row.status === 'live' ? t('Meeting deleted · Still shared') : t('Meeting deleted')}</span>}
    {row.problem && row.status === 'live' && <span className="link-attention">{t('Changes not shared. Open the link to retry.')}</span>}
  </span></span><span className="link-end link-status">{row.status === 'live' ? t('Ends {date}', { date: shareDate(row.expiresAt) }) : <><span>{t('No longer shared')}</span><small>{row.status === 'expired' ? t('Expired {date}', { date: shareDate(row.endedAt ?? row.expiresAt) }) : t('Stopped {date}', { date: shareDate(row.endedAt ?? row.expiresAt) })}</small></>}</span></>
  return <div className="native-folder" data-testid="shared-links-page"><div className="native-library links-library" ref={scroll}>
    <h1>{t('Shared links')}</h1><p className="trash-note">{t('Open links can still be read. Stop sharing to remove access.')}</p>
    {failed && <InlineError testId="shared-links-error" retry={reload} />}
    <LoadingContent pending={!records && !failed} testId="shared-links-loading" skeleton={<MeetingListLoading grouped={false} />}>
      <div className="links-tools"><div className="links-controls"><div className="citation-tabs links-tabs" role="tablist" aria-label={t('Sharing status')} onKeyDown={event => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
        event.preventDefault(); const next = event.key === 'Home' ? 'open' : event.key === 'End' ? 'ended' : scope === 'open' ? 'ended' : 'open'
        changeScope(next); document.getElementById(`links-${next}-tab`)?.focus()
      }}>{(['open', 'ended'] as const).map(tab => <button key={tab} id={`links-${tab}-tab`} role="tab" aria-selected={scope === tab} tabIndex={scope === tab ? 0 : -1} aria-controls="links-panel" onClick={() => changeScope(tab)}>
        {tab === 'open' ? t('Open') : t('No longer shared')} <span>{tab === 'open' ? open.length : ended.length}</span>
      </button>)}</div><div className="results-field links-search"><Search size={16} aria-hidden="true" /><input ref={search} maxLength={200} aria-label={t('Search shared links')} placeholder={t('Search shared links')} value={query} onChange={e => { setQuery(e.target.value); changePage(0) }} />
        {query && <button aria-label={t('Clear search')} onClick={() => { setQuery(''); changePage(0); search.current?.focus() }}><X size={14} aria-hidden="true" /></button>}
      </div></div><div className="links-results"><span role="status">{matching.length ? t('{first}–{last} of {total} links', { first: page * PAGE_SIZE + 1, last: page * PAGE_SIZE + rows.length, total: matching.length }) : query.trim() ? t('No matches') : ''}</span>{pager()}</div></div>
      <section id="links-panel" role="tabpanel" aria-labelledby={`links-${scope}-tab`} className={`links-group ${scope === 'ended' ? 'ended' : ''}`}>
        {scope === 'open' && rows.length > 0 && <div ref={installSharedLinkHover} className="links-hover" aria-hidden="true" data-paused={!!manage} />}
        {scope === 'ended' && <p className="tombstone-note">{osWords({ mac: t('Kept on this Mac, even after the meeting is deleted.'), other: t('Kept on this computer, even after the meeting is deleted.') })}</p>}
        {rows.length ? <ul>{rows.map((row, index) => <li key={row.id} data-testid="shared-row" className="native-meeting-row">
          {scope === 'ended' ? <div className="native-meeting-link">{content(row)}</div> : <button className="native-meeting-link" data-testid="manage-link" aria-label={t('Manage link for {title}', { title: row.title })} onClick={event => {
            returnFocus.current = event.currentTarget; rowIndex.current = index; setManage(row.meetingId)
          }}>{content(row)}</button>}
        </li>)}</ul> : <p className="links-empty">{query.trim() ? t('No links match “{query}”.', { query: query.trim() }) : scope === 'ended' ? t('No past links yet.') : t('No open links. None of your shared links can be read.')}</p>}{pager(true)}
      </section>
    </LoadingContent>
  </div>{manage && <ShareDialog id={manage} onClose={() => {
    setManage(undefined)
    requestAnimationFrame(() => {
      const remaining = [...document.querySelectorAll<HTMLElement>('[data-testid=manage-link]')]
      const target = returnFocus.current?.isConnected ? returnFocus.current : remaining[Math.min(rowIndex.current, remaining.length - 1)]
      ;(target ?? document.getElementById(`links-${scope}-tab`))?.focus()
    })
  }} />}</div>
}
