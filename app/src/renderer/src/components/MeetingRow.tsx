import { usePopoverPresence } from '../motion'
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { autoUpdate, computePosition, flip, offset, shift } from '@floating-ui/dom'
import { ChevronRight, Folder as FolderIcon, ListChecks, Trash2 } from './Icons'
import { t } from '../../../shared/i18n'
import { deleteMeetingFromKey } from '../meetingRowKeys'
import { FolderPicker } from './FolderPicker'
import { FolderName } from './FolderDialogs'
import { addMeetingsToFolder } from '../folders'
import type { FolderMemberships } from '../folderSelection'
import { toasts } from './TrashToast'
import { useRecordingControls } from '../useRecordingControls'
import { RecordingMenuItems } from './RecordingMenuItems'
import { MicrophoneSubmenu } from './MicMenu'

/** Mouse and keyboard context menus share the same actions and selection. */
export function MeetingRow({ id, style, recording, paused = false, children, selected, targets, memberships, busy, onSelect, onClick, onTrash }: {
  id: string; style?: CSSProperties; recording: boolean; paused?: boolean; children: (openFolders: (suggestedId: string) => void) => ReactNode; selected: boolean; targets: string[]; busy: boolean
  memberships: FolderMemberships
  onSelect: () => void; onClick: (event: MouseEvent) => void; onTrash: (ids: string[]) => void
}) {
  const row = useRef<HTMLLIElement>(null), menu = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState<'suggestion' | { x: number; y: number } | null>(null)
  const presence = usePopoverPresence(open)
  const [inFolders, setInFolders] = useState(false), [namingFolder, setNamingFolder] = useState(false)
  const [suggestedId, setSuggestedId] = useState<string>()
  const folderTargets = suggestedId ? [id] : targets
  const controls = useRecordingControls(id, recording, paused)
  useEffect(() => {
    if (controls.pauseFailed) toasts.add({ type: 'error', title: controls.pauseFailed === 'pause' ? t("Couldn't pause the recording. Try again.") : t("Couldn't resume the recording. Try again.") })
  }, [controls.pauseFailed])
  const suggestion = () => row.current?.querySelector<HTMLButtonElement>('.note-folder-name')
  const focusRow = () => row.current?.querySelector<HTMLButtonElement>('.native-meeting-link')?.focus({ preventScroll: true })
  const close = () => { setOpen(null); focusRow() }
  const show = (anchor: NonNullable<typeof open>) => { setSuggestedId(undefined); setInFolders(false); setOpen(anchor) }

  useLayoutEffect(() => {
    if (!open || !row.current || !menu.current) return
    const popup = menu.current
    // Keep the picker attached to the card even if its last folder disappears.
    const anchor = open === 'suggestion' ? row.current.querySelector<HTMLElement>('.native-meeting-card') : { getBoundingClientRect: () => new DOMRect(open.x, open.y, 0, 0), contextElement: row.current }
    if (!anchor) return
    let live = true, focus = true
    const update = () => { void computePosition(anchor, popup, { strategy: 'fixed', placement: open === 'suggestion' ? 'bottom-end' : 'bottom-start', middleware: [offset(open === 'suggestion' ? 6 : 0), flip({ padding: 8 }), shift({ padding: 8, crossAxis: true })] }).then(({ x, y }) => {
      if (!live) return
      Object.assign(popup.style, { left: `${x}px`, top: `${y}px`, visibility: 'visible' })
      if (focus) { focus = false; popup.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled), [role="menuitemcheckbox"]:not(:disabled)')?.focus({ preventScroll: true }) }
    }) }
    const stop = autoUpdate(anchor, popup, update)
    return () => { live = false; stop() }
  }, [open, inFolders])
  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent) => { if (!menu.current?.contains(e.target as Node) && !suggestion()?.contains(e.target as Node)) setOpen(null) }
    document.addEventListener('pointerdown', away)
    return () => document.removeEventListener('pointerdown', away)
  }, [open])
  const menuKey = (e: KeyboardEvent) => {
    const items = Array.from(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled), [role="menuitemcheckbox"]:not(:disabled)') ?? [])
    const at = items.indexOf(document.activeElement as HTMLElement)
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close() }
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); items[(at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus() }
    else if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); items[e.key === 'Home' ? 0 : items.length - 1]?.focus() }
    else if (e.key === 'Tab') close()
  }
  return <li ref={row} style={style} data-row-id={id} className="native-meeting-row" data-menu-open={!!open} data-selected={selected}
    onClickCapture={e => { if (row.current?.contains(e.target as Node) && (e.target as HTMLElement).closest('.native-meeting-link')) onClick(e) }}
    onContextMenu={(e) => { if (!row.current?.contains(e.target as Node)) return; e.preventDefault(); show({ x: e.clientX, y: e.clientY }) }}
    onKeyDown={(e) => {
      if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) { e.preventDefault(); const box = row.current!.getBoundingClientRect(); show({ x: box.left + 20, y: box.bottom }); return }
      deleteMeetingFromKey(e, e.target === row.current?.querySelector('.native-meeting-link'), busy || (recording && !selected), () => onTrash(targets))
    }}>
    {children(folderId => {
      if (open && inFolders) { setOpen(null); suggestion()?.focus({ preventScroll: true }) }
      else { setSuggestedId(folderId); setInFolders(true); setOpen('suggestion') }
    })}
    {presence.value && createPortal(<div {...presence.props} ref={menu} data-testid="meeting-row-menu" role="menu" aria-label={t('More')} onKeyDown={menuKey}
      className="menu-entry meeting-row-menu" style={{ visibility: 'hidden' }}>
      {inFolders ? <FolderPicker key={folderTargets.join(',')} meetingIds={folderTargets} memberships={memberships} suggestedId={memberships[id]?.length ? undefined : suggestedId} testId="meeting-row-folders" onNew={() => { close(); setNamingFolder(true) }} /> : <>
        <RecordingMenuItems actions={recording ? { paused, busy: controls.pausing, pause: () => { void controls.togglePause() }, stop: controls.stop } : undefined} close={close} />
        {!selected && <><button role="menuitem" data-testid="meeting-select" onClick={() => { onSelect(); close() }}><ListChecks size={15} aria-hidden="true" />{t('Select')}</button><div role="separator" className="meeting-menu-divider" /></>}
        <button role="menuitem" aria-haspopup="menu" onClick={() => setInFolders(true)}><FolderIcon size={15} aria-hidden="true" /><span className="flex-1">{selected ? t('Add {count} meetings to folder', { count: targets.length }) : t('Add to folder')}</span><ChevronRight size={14} aria-hidden="true" className="rtl:-scale-x-100" /></button>
        <button role="menuitem" data-testid="past-note-trash" disabled={busy || (recording && !selected)} title={recording ? t('Stop the recording first') : undefined} className="text-danger" onClick={() => { close(); onTrash(targets) }}><Trash2 size={15} aria-hidden="true" />{selected ? t('Move {count} meetings to Trash', { count: targets.length }) : t('Move to Trash')}</button>
        {recording && <><div role="separator" className="workspace-menu-divider" /><MicrophoneSubmenu onClose={close} /></>}
      </>}
    </div>, document.body)}
    {namingFolder && <FolderName onDone={(made) => {
      setNamingFolder(false); focusRow()
      if (made) void addMeetingsToFolder(made.id, folderTargets).catch(() => toasts.add({ type: 'error', title: t("Yogurt couldn't make that change. Try again.") }))
    }} />}
  </li>
}
