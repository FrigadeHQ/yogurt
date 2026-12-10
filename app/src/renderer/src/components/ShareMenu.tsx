import { usePopoverPresence } from '../motion'
import { retryToast, toasts } from './TrashToast'
import { Copy, Check, CircleAlert, FileDown, Lock, Link as LinkIcon, Settings } from './Icons'
import { ShareDialog } from './ShareDialog'
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { t } from '../../../shared/i18n'
import { command, onMac } from '../keys'
import { flushOpenNotes } from '../noteAutosave'
import { shareTarget } from '../../../shared/exportNotes'
import type { NoteStatus } from '../../../shared/types'
import type { SharedLink } from '../../../shared/sharing'
import { useBoundaryTime } from '../dates'
import { PopupLayer } from './PopupLayer'

type Feedback = { text: string; kind: 'copied' | 'saved' | 'notice' | 'error' }

/** Link, copy and export share one entry. Saving before use protects the latest edits. */
export function ShareMenu({ id, shown, status, hasEnhanced, hasNotes, hasTranscript, trashed, beforeUse }: { id: string; shown: 'mine' | 'enhanced'; status: NoteStatus; hasEnhanced: boolean; hasNotes: boolean; hasTranscript: boolean; trashed: boolean; beforeUse: () => Promise<boolean> }) {
  const [sharing, setSharing] = useState(false)
  const [open, setOpen] = useState<false | 'pointer' | 'keyboard'>(false)
  const presence = usePopoverPresence(open)
  const [said, setSaid] = useState<Feedback>()
  const root = useRef<HTMLDivElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const items = useRef<Array<HTMLButtonElement | null>>([])
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const target = shareTarget(shown, status, hasEnhanced)
  const [linkState, setLinkState] = useState<{ id: string; share?: SharedLink; failed?: boolean }>()
  const currentLink = linkState?.id === id ? linkState : undefined
  const now = useBoundaryTime(currentLink?.share?.expiresAt)
  const linked = currentLink?.share?.status === 'live' && currentLink.share.expiresAt > now
  useEffect(() => {
    let active = true, sequence = 0
    const load = async () => {
      const request = ++sequence
      try {
        // Menu state needs only public metadata; link secrets stay behind an explicit action.
        const links = await window.yogurt.share.list()
        if (active && request === sequence) setLinkState({ id, share: links.filter(link => link.meetingId === id).sort((a, b) => b.createdAt - a.createdAt)[0] })
      } catch { if (active && request === sequence) setLinkState({ id, failed: true }) }
    }
    void load()
    const off = window.yogurt.share.onChange(load)
    return () => { active = false; off() }
  }, [id, !!open])

  const say = useCallback((text: string, kind: Feedback['kind'] = 'notice') => {
    setSaid({ text, kind })
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setSaid(undefined), 2000)
  }, [])
  // a message belongs to the note it was said in
  useEffect(() => { setSaid(undefined); setOpen(false); setSharing(false); return () => clearTimeout(timer.current) }, [id])

  const { side, writing, fellBack } = target
  const summaryWriting = shareTarget('enhanced', status, hasEnhanced).writing
  const summaryReason = summaryWriting ? t('Writing the summary') : !hasEnhanced ? t('No summary yet.') : undefined
  const createReason = !currentLink ? t('Loading…') : trashed ? t('This note is no longer available to share.') : undefined
  const copyLinkReason = currentLink?.share?.problem === 'storage' ? t('Unavailable') : undefined
  const copy = useCallback(async (what: 'notes' | 'transcript', selected = shown) => {
    const { side, writing, fellBack } = shareTarget(selected, status, hasEnhanced)
    // the notes are still coming in: what is on screen is not whole, so nothing is copied
    if (what === 'notes' && writing) { say(t('Writing the summary')); return }
    if (what === 'notes' && !await beforeUse()) { say(t("Couldn't save your latest changes. Try again before copying."), 'error'); return }
    const r = await window.yogurt.share.copy(id, what, side)
    say(r === 'failed' ? t("Couldn't copy. Try again.") : r === 'nothing' ? t('Nothing to copy yet') : what === 'notes' && fellBack ? t('Copied your notes') : t('Copied'),
      r === 'failed' ? 'error' : r === 'nothing' ? 'notice' : 'copied')
  }, [id, shown, status, hasEnhanced, beforeUse, say])
  const exporting = useRef(false)
  const save = async (retry = false) => {
    if (exporting.current) return
    const toastId = 'share-export-error-' + id
    toasts.close(toastId)
    const failed = (message: string) => retryToast(toastId, message, 'share-export-retry', () => save(true), 'share-export-error')
    setSaid(undefined)
    if (writing) { say(t('Writing the summary')); return }
    exporting.current = true
    try {
      if (!await beforeUse() || (retry && !await flushOpenNotes())) { failed(t("Couldn't save your latest changes. Try again before exporting.")); return }
      if (retry && side === 'enhanced') {
        const current = await window.yogurt.notes.get(id)
        if (shareTarget(side, current.status, current.enhanced != null).writing) {
          say(t('Writing the summary'))
          return
        }
      }
      const r = await window.yogurt.share.save(id, side)
      if (r === 'saved') say(fellBack ? t('Saved your notes') : t('Saved'), 'saved')
      else if (r === 'failed') failed(t("Couldn't save the file"))
    } catch { failed(t("Couldn't save the file")) }
    finally { exporting.current = false }
  }
  const run = (fn: () => void) => { setOpen(false); button.current?.focus(); fn() }
  const openDialog = () => {
    void beforeUse().then(saved => { if (saved) setSharing(true); else say(t("Couldn't save your latest changes. Try again before sharing."), 'error') }).catch(() => say(t("Couldn't save your latest changes. Try again before sharing."), 'error'))
  }
  const copyLink = async () => {
    try {
      const result = await window.yogurt.share.copyLink(id)
      setLinkState({ id, share: result.share })
      say(result.copied ? t('Copied') : t("Couldn't copy. Try again."), result.copied ? 'copied' : 'error')
    } catch { say(t("Couldn't copy. Try again."), 'error') }
  }

  useEffect(() => {
    const key = (e: globalThis.KeyboardEvent) => {
      if (!e.repeat && command(e) && e.shiftKey && !e.altKey && !(onMac() && e.ctrlKey) && e.key.toLowerCase() === 'c') { e.preventDefault(); void copy('notes') }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [copy])

  useEffect(() => {
    if (!open) return
    const away = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node) && !menu.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', away)
    return () => document.removeEventListener('mousedown', away)
  }, [open])
  const mountMenu = useCallback((el: HTMLDivElement | null) => {
    menu.current = el
    if (el && open) items.current.find(item => item && !item.disabled)?.focus({ preventScroll: true })
  }, [open, linked, !!currentLink])

  const onMenuKey = (e: KeyboardEvent) => {
    const list = items.current.filter((item) => item && !item.disabled) as HTMLButtonElement[]
    const at = list.indexOf(document.activeElement as HTMLButtonElement)
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setOpen(false); button.current?.focus() }
    else if (e.key === 'ArrowDown') { e.preventDefault(); list[(at + 1) % list.length]?.focus() }
    else if (e.key === 'ArrowUp') { e.preventDefault(); list[(at - 1 + list.length) % list.length]?.focus() }
    else if (e.key === 'Home') { e.preventDefault(); list[0]?.focus() }
    else if (e.key === 'End') { e.preventDefault(); list.at(-1)?.focus() }
    // Tab leaves from the button, so focus goes on to what follows it
    else if (e.key === 'Tab') { setOpen(false); button.current?.focus() }
  }

  const row = 'workspace-menu-row'
  const copied = said?.kind === 'copied'
  const label = (text: string, reason?: string) => <span className="flex flex-col"><span>{text}</span>{reason && <small aria-hidden="true" className="text-[11px] leading-4">{reason}</small>}</span>
  return (
    <div ref={root} data-testid="share-group" className="share-group relative flex items-center gap-0.5">
      {/* Feedback does not resize the titlebar controls or compete with the centered wordmark. */}
      <PopupLayer anchor={button}>
      <span data-testid="share-said" data-tone={said?.kind} role="status" aria-live="polite" aria-atomic="true"
        className={`pointer-events-none flex w-max max-w-[min(280px,calc(100vw-48px))] items-start gap-1.5 rounded-md text-xs text-muted ${said ? 'border border-line bg-float px-2.5 py-1.5 shadow-[var(--shadow-soft)]' : ''}`}>
        {said && <>
          {(said.kind === 'copied' || said.kind === 'saved') && <Check data-testid="share-success" size={12} aria-hidden="true" className="mt-px shrink-0" />}
          {said.kind === 'error' && <CircleAlert size={12} aria-hidden="true" className="mt-px shrink-0 text-danger" />}
          {said.text}
        </>}
      </span>
      </PopupLayer>
      <button ref={button} data-testid="share-button" data-state={copied ? 'copied' : 'idle'} aria-haspopup="menu" aria-expanded={!!open} title={t('Share')}
        onKeyDown={(e) => { if (e.key === 'ArrowDown') { e.preventDefault(); setOpen('keyboard') } }}
        onClick={(e) => setOpen((o) => o ? false : e.detail > 0 ? 'pointer' : 'keyboard')} className="ghost-btn">
        {/* the status under the button confirms a copy; the button itself stays put */}
        <Lock size={14} aria-hidden="true" /><span>{t('Share')}</span>
      </button>
      {presence.value && (
        <PopupLayer anchor={button}>
        <div ref={mountMenu} data-testid="share-menu" {...presence.props} role="menu" aria-label={t('Share')} onKeyDown={onMenuKey}
          className="menu-entry workspace-menu">
          {linked ? <>
            <button ref={(el) => { items.current[0] = el }} role="menuitem" data-testid="share-copy-link" disabled={!!copyLinkReason} aria-description={copyLinkReason}
              onClick={() => run(() => void copyLink())} className={row}><LinkIcon size={15} aria-hidden="true" />{label(t('Copy link'), copyLinkReason)}</button>
            <button ref={(el) => { items.current[1] = el }} role="menuitem" data-testid="share-link-settings" onClick={() => run(openDialog)} className={row}>
              <Settings size={15} aria-hidden="true" />{t('Link settings…')}</button>
          </> : <button ref={(el) => { items.current[0] = el }} role="menuitem" data-testid="share-create-link" disabled={!!createReason} aria-description={createReason}
            onClick={() => run(openDialog)} className={row}><LinkIcon size={15} aria-hidden="true" />{label(currentLink?.failed ? t('Link settings…') : t('Create link…'), createReason)}</button>}
          <div role="separator" className="workspace-menu-divider" />
          <button ref={(el) => { items.current[2] = el }} role="menuitem" data-testid="share-copy-summary" disabled={!!summaryReason} aria-description={summaryReason}
            onClick={() => run(() => void copy('notes', 'enhanced'))} className={row}>
            <Copy size={15} aria-hidden="true" className="flex-none text-muted" />{label(t('Copy summary'), summaryReason)}
          </button>
          <button ref={(el) => { items.current[3] = el }} role="menuitem" data-testid="share-copy-notes" disabled={!hasNotes} aria-description={!hasNotes ? t('Nothing to copy yet') : undefined} onClick={() => run(() => void copy('notes', 'mine'))} className={row}>
            <Copy size={15} aria-hidden="true" className="flex-none text-muted" />{label(t('Copy my notes'), !hasNotes ? t('Nothing to copy yet') : undefined)}
          </button>
          <button ref={(el) => { items.current[4] = el }} role="menuitem" data-testid="share-copy-transcript" disabled={!hasTranscript} aria-description={!hasTranscript ? t('Nothing to copy yet') : undefined} onClick={() => run(() => void copy('transcript'))} className={row}>
            <Copy size={15} aria-hidden="true" className="flex-none text-muted" />{label(t('Copy transcript'), !hasTranscript ? t('Nothing to copy yet') : undefined)}
          </button>
          <div role="separator" className="workspace-menu-divider" />
          <button ref={(el) => { items.current[5] = el }} role="menuitem" data-testid="share-export" disabled={writing} aria-description={writing ? t('Writing the summary') : undefined} onClick={() => run(() => void save())} className={row}>
            <FileDown size={15} aria-hidden="true" className="text-muted" />{label(t('Save Markdown…'), writing ? t('Writing the summary') : undefined)}
          </button>
        </div>
        </PopupLayer>
      )}
      {sharing && <ShareDialog id={id} onClose={() => { setSharing(false); button.current?.focus() }} />}
    </div>
  )
}
