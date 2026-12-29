import { isLocalAsr, type LocalAsr } from '../../../shared/localAsr'
import { Modal, ModalClose } from './Modal'
import { ActionTooltip } from './ActionTooltip'
import { Tooltip } from '@base-ui/react/tooltip'
import { usePopoverPresence } from '../motion'
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { AudioLines, ChevronRight, Ellipsis, Folder as FolderIcon, Pencil, RotateCcw, Trash2 } from './Icons'
import { RegenerateForm } from './RegenerateForm'
import { t } from '../../../shared/i18n'
import { summaryActivityLabel } from '../summaryPresentation'
import { RecordingMenuItems, type RecordingMenuActions } from './RecordingMenuItems'
import { PopupLayer } from './PopupLayer'

/** Only show generation when it can produce a summary; explain temporary waits. */
export function summaryAction({ hasSummary, hasContent, recording, busy, downloading, trashed }: {
  hasSummary: boolean; hasContent: boolean; recording: boolean; busy: boolean; downloading: boolean; trashed: boolean
}) {
  if (trashed || (!hasSummary && !hasContent)) return undefined
  return {
    label: hasSummary ? t('Regenerate summary') : t('Generate summary'),
    reason: recording ? t('Available after recording') : downloading ? t('Waiting for Yogurt AI to download') : busy ? summaryActivityLabel('summarizing') : undefined,
  }
}

/** The note's actions share one menu and one anchor for folders and generation. */
export function NoteMenu({ recordingActions, transcription, recording, savePending, onRename, onDelete, folders, trashed, generation, hasSummary, edited, rewriteOpen, setRewriteOpen, onWriteAgain }: {
  recordingActions?: RecordingMenuActions
  transcription?: {reason?:string;run:()=>void;local?:(server:LocalAsr)=>void}
  recording: boolean; savePending?: boolean; onRename: () => void; onDelete: () => void; folders?: (close: () => void) => ReactNode
  /** in the Trash already: Delete is for good */
  trashed?: boolean
  generation: ReturnType<typeof summaryAction>; hasSummary: boolean; edited: boolean
  rewriteOpen: boolean; setRewriteOpen: (open: boolean) => void; onWriteAgain: (note: string) => void
}) {
  const [open, setOpen] = useState<false | 'pointer' | 'keyboard'>(false)
  const presence = usePopoverPresence(rewriteOpen && generation ? 'rewrite' : open)
  const [localOpen, setLocalOpen] = useState(false)
  const [inFolders, setInFolders] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)

  const close = (restore = true) => { setOpen(false); setRewriteOpen(false); if (restore) button.current?.focus({ preventScroll: true }) }
  useEffect(() => { if (!generation) setRewriteOpen(false) }, [!!generation])
  useEffect(() => {
    if (!open && !rewriteOpen) { if (!presence.value) setInFolders(false); return }
    const away = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node) && !menu.current?.contains(e.target as Node)) close(false) }
    document.addEventListener('mousedown', away)
    return () => document.removeEventListener('mousedown', away)
  }, [open, rewriteOpen, presence.value])
  const mountMenu = useCallback((el: HTMLDivElement | null) => {
    menu.current = el
    if (open || rewriteOpen) el?.querySelector<HTMLElement>(rewriteOpen ? 'input' : '[role="menuitem"]:not(:disabled), [role="menuitemcheckbox"]:not(:disabled)')?.focus({ preventScroll: true })
  }, [open, rewriteOpen])
  const onKey = (e: KeyboardEvent) => {
    const list = Array.from(menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled), [role="menuitemcheckbox"]') ?? [])
    const at = list.indexOf(document.activeElement as HTMLButtonElement)
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setOpen(false); button.current?.focus() }
    else if (e.key === 'ArrowDown') { e.preventDefault(); list[(at + 1) % list.length]?.focus() }
    else if (e.key === 'ArrowUp') { e.preventDefault(); list[(at - 1 + list.length) % list.length]?.focus() }
    else if (e.key === 'Tab') { setOpen(false); button.current?.focus({ preventScroll: true }) }
  }
  const run = (fn: () => void) => { setOpen(false); fn() }

  const row = 'workspace-menu-row'
  return (
    <div ref={root} className="relative">
      {localOpen && transcription?.local && <LocalRead onCancel={() => { setLocalOpen(false); close() }}
        onSubmit={server => { setLocalOpen(false); close(); transcription.local?.(server) }} />}
      <ActionTooltip><button ref={button} data-testid="note-menu-button" aria-haspopup={rewriteOpen ? "dialog" : "menu"} aria-expanded={!!open || rewriteOpen} aria-label={t('More')}
        onClick={(e) => { if (rewriteOpen) close(); else setOpen((o) => o ? false : e.detail > 0 ? 'pointer' : 'keyboard') }} className="ghost-btn workspace-icon"><Ellipsis size={17} aria-hidden="true" /></button></ActionTooltip>
      {presence.value === 'rewrite' ? (
        <PopupLayer anchor={button}>
        <div ref={mountMenu} key="rewrite" role="dialog" data-testid="note-regenerate" aria-label={hasSummary ? t('Regenerate summary') : t('Generate summary')}
          {...presence.props} data-anchor="end"
          className="menu-entry summary-regenerate" onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close() } }}>
          <RegenerateForm active={rewriteOpen} hasSummary={hasSummary} edited={edited} disabled={!generation || !!generation.reason}
            onClose={close} onSubmit={(note) => { if (!generation || generation.reason) return; close(); onWriteAgain(note) }} />
        </div>
        </PopupLayer>
      ) : presence.value && (
        <PopupLayer anchor={button}>
        <div ref={mountMenu} key="menu" data-testid="note-menu" {...presence.props} role="menu" data-anchor="end" aria-label={t('More')} onKeyDown={onKey}
          className="menu-entry workspace-menu">
          {inFolders && folders ? folders(() => { setOpen(false); button.current?.focus() }) : <>
          <RecordingMenuItems actions={recordingActions} close={() => close()} className={row} />
          <button role="menuitem" data-testid="note-rename" onClick={() => run(onRename)} className={row}>
            <Pencil size={15} aria-hidden="true" className="text-muted" />{t('Rename')}
          </button>
          {folders && <button role="menuitem" data-testid="note-add-to-folder" aria-haspopup="menu" onClick={() => {
            setInFolders(true)
            // the list takes the menu's place: keyboard focus moves to its first folder
            requestAnimationFrame(() => menu.current?.querySelector<HTMLElement>('[role="menuitemcheckbox"], [role="menuitem"]')?.focus())
          }} className={row}>
            <FolderIcon size={15} aria-hidden="true" className="text-muted" /><span className="flex-1">{t('Add to folder')}</span><ChevronRight size={14} aria-hidden="true" className="text-muted rtl:-scale-x-100" />
          </button>}
          {transcription&&<Tooltip.Root disabled={!transcription.reason}><Tooltip.Trigger closeOnClick={false} role="menuitem" data-testid="note-transcribe-again" aria-disabled={!!transcription.reason} aria-description={transcription.reason} onClick={()=>{if(!transcription.reason)run(transcription.run)}} className={`${row} whitespace-nowrap`}><AudioLines size={15} className="text-muted" aria-hidden="true"/>{t('Transcribe again')}</Tooltip.Trigger><Tooltip.Portal><Tooltip.Positioner side="left" sideOffset={6} className="z-[80]"><Tooltip.Popup role="tooltip" className="rounded-md border border-line bg-float px-2 py-1 text-xs text-ink shadow-[var(--shadow)]">{transcription.reason}</Tooltip.Popup></Tooltip.Positioner></Tooltip.Portal></Tooltip.Root>}
          {generation && <Tooltip.Root disabled={!generation.reason}><Tooltip.Trigger closeOnClick={false} role="menuitem" data-testid="note-write-again" aria-disabled={!!generation.reason}
            aria-description={generation.reason}
            onClick={() => { if (generation.reason) return; setOpen(false); setRewriteOpen(true) }}
            className={`${row} whitespace-nowrap`}>
            <RotateCcw size={15} aria-hidden="true" className="text-muted" />{generation.label}
          </Tooltip.Trigger>
            <Tooltip.Portal><Tooltip.Positioner side="left" align="center" sideOffset={6} collisionPadding={12} className="z-[80]">
              <Tooltip.Popup role="tooltip" className="rounded-md border border-line bg-float px-2 py-1 text-xs whitespace-nowrap text-ink shadow-[var(--shadow)]">{generation.reason}</Tooltip.Popup>
            </Tooltip.Positioner></Tooltip.Portal>
          </Tooltip.Root>}
          {transcription?.local && <button role="menuitem" data-testid="note-local-asr" aria-haspopup="dialog" className={row}
            onClick={() => run(() => setLocalOpen(true))}>
            <AudioLines size={15} className="text-muted" aria-hidden="true" /><span className="truncate">{t('Transcribe via local server…')}</span>
          </button>}
          <button role="menuitem" data-testid="note-delete" disabled={recording || savePending} title={recording ? t('Stop the recording first') : savePending ? t('Finish saving first') : undefined} aria-description={recording ? t('Stop the recording first') : savePending ? t('Finish saving first') : undefined} onClick={() => run(() => { button.current?.focus(); onDelete() })} className={`${row} text-danger`}>
            <Trash2 size={15} aria-hidden="true" />
            <span>{trashed ? t('Delete forever') : t('Move to Trash')}</span>
          </button>
          </>}
        </div>
        </PopupLayer>
      )}
    </div>
  )
}

function LocalRead({ onCancel, onSubmit }: { onCancel: () => void; onSubmit: (server: LocalAsr) => void }) {
  const [port, setPort] = useState('8000')
  const [model, setModel] = useState('sensevoice')
  const server = { port: Number(port), model: model.trim() }
  const valid = /^\d{4,5}$/.test(port) && isLocalAsr(server)
  return <Modal title={t('Transcribe again')} description={t('Only send this recording to a local server you trust. If it fails, Yogurt uses its built-in models.')} onCancel={onCancel}>
    <form className="grid gap-3" onSubmit={e => { e.preventDefault(); if (valid) onSubmit(server) }}>
      <label className="grid gap-1 px-5 text-sm">{t('OpenAI-compatible server')}
        <span className="flex items-center gap-1" dir="ltr">http://127.0.0.1:
          <input data-dialog-focus data-testid="local-asr-port" aria-label={t('Address')} className="summary-regenerate-input min-w-0"
            inputMode="numeric" maxLength={5} value={port} onChange={e => setPort(e.target.value)} />
        </span>
        <span className="text-xs text-muted" dir="ltr">/v1/audio/transcriptions</span>
      </label>
      <label className="grid gap-1 px-5 text-sm">{t('Model')}
        <input data-testid="local-asr-model" className="summary-regenerate-input" dir="ltr" maxLength={128}
          value={model} onChange={e => setModel(e.target.value)} />
      </label>
      <div className="modal-actions">
        <button type="submit" className="modal-button primary" data-testid="local-asr-confirm" disabled={!valid}>{t('Transcribe again')}</button>
        <ModalClose type="button" className="workspace-button" data-dialog-cancel>{t('Cancel')}</ModalClose>
      </div>
    </form>
  </Modal>
}
