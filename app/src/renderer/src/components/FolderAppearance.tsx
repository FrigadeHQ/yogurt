import { ActionTooltip } from './ActionTooltip'
import { useEffect, useId, useLayoutEffect, useRef, useState, type ComponentProps, type KeyboardEvent, type ReactElement } from 'react'
import { Folder, Star, Heart, Flag, Bookmark, BriefcaseBusiness, FolderPeople, Handshake, FolderChat, Video, CalendarDays, Clock, Target, Lightbulb, Rocket, Code, Palette, Megaphone, GraduationCap, BookOpen, FlaskConical, Coffee, House, Plane } from './Icons'
import { FOLDER_ICONS, FOLDER_COLORS, type FolderAppearance, type FolderIconId, type FolderColor } from '../../../shared/folderAppearance'
import { useOrderedFolders } from '../folders'
import { language, t } from '../../../shared/i18n'

const icons = { folder: Folder, star: Star, heart: Heart, flag: Flag, bookmark: Bookmark, briefcase: BriefcaseBusiness, users: FolderPeople,
  handshake: Handshake, message: FolderChat, video: Video, calendar: CalendarDays, clock: Clock, target: Target, lightbulb: Lightbulb,
  rocket: Rocket, code: Code, palette: Palette, megaphone: Megaphone, graduation: GraduationCap, book: BookOpen, flask: FlaskConical, coffee: Coffee, house: House, plane: Plane }

export function FolderGlyph({ appearance, size = 16 }: { appearance: FolderAppearance; size?: number }) {
  const Icon = icons[appearance.icon] ?? Folder
  return <span className="folder-glyph" data-folder-icon={appearance.icon} data-folder-color={appearance.color} aria-hidden="true"><Icon size={size} /></span>
}

/** The same filed-folder label in the meeting list and the note's picker button. */
export function FolderPill({ folder, loading = false, ...button }: { folder: FolderAppearance & { name: string }; loading?: boolean } & ComponentProps<'button'>) {
  const props = { className: 'meeting-folder-pill', 'data-folder-color': folder.color, title: folder.name }
  const content = <><span className="meeting-folder-dot" aria-hidden="true" /><span className="meeting-folder-name">{loading ? <span className="loading-bar" style={{ width: 46 }} /> : folder.name}</span></>
  return button.onClick ? <button {...button} {...props} disabled={loading}>{content}</button> : <span {...props}>{content}</span>
}

type FiledFolder = FolderAppearance & { id: string; name: string }

type FolderLabel = (folder: FiledFolder, inPanel: boolean) => ReactElement

/** Keep the count outside the named controls so it never opens a meeting or its picker. */
function FolderMore({ folders, children, loading }: { folders: FiledFolder[]; children?: FolderLabel; loading?: boolean }) {
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLSpanElement>(null)
  const [open, setOpen] = useState(false)
  useLayoutEffect(() => {
    if (!open) return
    panel.current?.showPopover()
    const dismiss = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      if (panel.current?.contains(document.activeElement)) trigger.current?.focus({ preventScroll: true })
      setOpen(false)
    }
    document.addEventListener('keydown', dismiss, true)
    return () => document.removeEventListener('keydown', dismiss, true)
  }, [open])
  const count = '+' + (folders.length - 2).toLocaleString(language())
  return <span className="folder-overflow"
    onPointerEnter={() => { if (!loading) setOpen(true) }}
    onPointerLeave={e => { if (!e.currentTarget.matches(':focus-within')) setOpen(false) }}
    onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false) }}>
    <button type="button" ref={trigger} disabled={loading} data-testid="folder-more" className="meeting-folder-pill folder-more"
      aria-label={t('Folders') + ' ' + count} aria-expanded={open} aria-controls={open ? id : undefined}
      onFocus={() => setOpen(true)} onClick={e => { e.stopPropagation(); setOpen(true) }}>
      <bdi dir="ltr">{count}</bdi>
    </button>
    {open && <span ref={panel} id={id} popover="manual" className="folder-fan" role="group" aria-label={t('Folders')}
      onClick={e => { e.stopPropagation(); setOpen(false) }}>
      {folders.map(f => children ? children(f, true) : <FolderPill key={f.id} folder={f} />)}
    </span>}
  </span>
}

function NamedFolders({ folders, children }: { folders: FiledFolder[]; children?: FolderLabel }) {
  return folders.slice(0, 2).map(folder => <span className="meeting-folder-slot" key={folder.id}>
    {children ? children(folder, false) : <FolderPill folder={folder} />}
  </span>)
}

export function FolderSlots({ folders, children, loading }: { folders: FiledFolder[]; children?: FolderLabel; loading?: boolean }) {
  return <>
    <NamedFolders folders={folders}>{children}</NamedFolders>
    {folders.length > 2 && <FolderMore folders={folders} loading={loading}>{children}</FolderMore>}
  </>
}

/** Only the label fades. The picker button, focus and popover anchor stay put. */
function FolderValue({ children, reduced }: { children: ReactElement; reduced: boolean }) {
  const last = useRef(children)
  const [leaving, setLeaving] = useState<ReactElement>()
  useLayoutEffect(() => {
    if (reduced) setLeaving(undefined)
    else if (last.current.key !== children.key) setLeaving(last.current)
    last.current = children
  }, [children, reduced])
  return <>
    <span data-testid="note-folders-summary">{children}</span>
    {leaving && <span key={leaving.key} className="note-folder-leaving" aria-hidden="true" inert onAnimationEnd={() => setLeaving(undefined)}>{leaving}</span>}
  </>
}

/** The named pills share the picker button. The count previews all memberships. */
export function FolderStack({ folders: members, reduced, ...picker }: ComponentProps<'button'> & { folders: FiledFolder[]; reduced: boolean }) {
  const folders = useOrderedFolders(members)
  const empty = folders.length === 0
  const label = empty ? t('Add to folder') : folders.map(f => f.name).reduce((a, b) => t('{a}, {b}', { a, b }))
  const membership = folders.map(f => f.id).join(',')
  return <span className="folder-stack">
    <button {...picker} className="note-chip" data-empty={empty || undefined} data-pills={!empty || undefined} aria-label={label} title={empty ? label : undefined}>
      <FolderValue reduced={reduced}>
        <span key={membership} className="note-folder-value">
          {empty ? <><Folder size={14} aria-hidden="true" className="folder-glyph" /><span className="truncate">{label}</span></>
            : <NamedFolders folders={folders} />}
        </span>
      </FolderValue>
    </button>
    {folders.length > 2 && <FolderMore folders={folders}>{folder =>
      <FolderPill key={folder.id} folder={folder} onClick={picker.onClick} data-opens="true" />
    }</FolderMore>}
  </span>
}

function arrowChoice(e: KeyboardEvent<HTMLDivElement>, columns: number) {
  const rtl = getComputedStyle(e.currentTarget).direction === 'rtl'
  const delta = e.key === 'ArrowDown' ? columns : e.key === 'ArrowUp' ? -columns : e.key === 'ArrowRight' ? (rtl ? -1 : 1) : e.key === 'ArrowLeft' ? (rtl ? 1 : -1) : 0
  if (!delta && e.key !== 'Home' && e.key !== 'End') return
  const choices = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]:not(:disabled)'))
  if (!choices.length) return
  e.preventDefault()
  const at = choices.indexOf(document.activeElement as HTMLButtonElement)
  const next = e.key === 'Home' ? 0 : e.key === 'End' ? choices.length - 1 : (at + delta + choices.length) % choices.length
  choices[next].focus(); choices[next].click()
}

export function FolderChoices({ value, onChange, disabled }: { value: FolderAppearance; onChange: (value: FolderAppearance) => void; disabled: boolean }) {
  return <div className="folder-choices">
    <div className="folder-choice-label">{t('Icon')}</div>
    <div className="folder-icon-grid" data-folder-color={value.color} role="radiogroup" aria-label={t('Icon')} onKeyDown={(e) => arrowChoice(e, 6)}>
      {(Object.keys(FOLDER_ICONS) as FolderIconId[]).map((icon) => <ActionTooltip key={icon}><button type="button" role="radio" aria-checked={icon === value.icon}
        data-dialog-focus={icon === value.icon ? true : undefined} aria-label={t(FOLDER_ICONS[icon])} tabIndex={icon === value.icon ? 0 : -1} disabled={disabled}
        data-testid={`folder-icon-${icon}`} onClick={() => onChange({ ...value, icon })}>
        <FolderGlyph appearance={{ icon, color: value.color }} size={20} />
      </button></ActionTooltip>)}
    </div>
    <div className="folder-choice-label">{t('Color')}</div>
    <div className="folder-color-grid" role="radiogroup" aria-label={t('Color')} onKeyDown={(e) => arrowChoice(e, 1)}>
      {(Object.keys(FOLDER_COLORS) as FolderColor[]).map((color) => <ActionTooltip key={color}><button type="button" role="radio" aria-checked={color === value.color}
        aria-label={t(FOLDER_COLORS[color])} tabIndex={color === value.color ? 0 : -1} disabled={disabled}
        data-testid={`folder-color-${color}`} data-folder-color={color} onClick={() => onChange({ ...value, color })}><span /></button></ActionTooltip>)}
    </div>
  </div>
}
