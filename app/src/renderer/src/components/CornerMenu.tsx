import { useEffect, useRef, useState } from 'react'
import { DirectionProvider } from '@base-ui/react/direction-provider'
import { Menu } from '@base-ui/react/menu'
import { Tooltip } from '@base-ui/react/tooltip'
import { Logo as CornerMark } from './Logo'
import { ActionTooltipPopup } from './ActionTooltipPopup'
import { Keyboard, Link, Megaphone, Smartphone, MessageCircle, SidebarSettings as Settings, Trash2 } from './Icons'
import { dirOf, language, t } from '../../../shared/i18n'
import { keys } from '../keys'
import { cornerLinks, cornerRows, knownRelease, newerRelease } from './cornerMenuModel'

const seenKey = 'yogurt.corner-menu.opened-release'
function readVersion() {
  try { return localStorage.getItem(seenKey) } catch { return null }
}

export function CornerMenu({ visible, section, release, go, shortcuts }: { visible: boolean; section: string; release?: string; go(route: string): void; shortcuts(): void }) {
  const [seen, setSeen] = useState(readVersion)
  const [open, setOpen] = useState(false)
  const [entering, setEntering] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const destination = useRef<'shortcuts' | 'shared-links' | 'trash' | 'settings' | null>(null)
  // A native shortcut or a narrow resize can hide the trigger while its portalled menu is open.
  useEffect(() => { if (!visible) setOpen(false) }, [visible])
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === seenKey || event.key === null) setSeen(readVersion())
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [])

  const unread = newerRelease(release, seen)
  const rememberRelease = async () => {
    const opened = release ?? knownRelease(await window.yogurt.updates.status().catch(() => undefined))
    if (!opened || !newerRelease(opened, seen) || !newerRelease(opened, readVersion())) return
    setSeen(opened)
    try { localStorage.setItem(seenKey, opened) } catch { /* still remembered for this session */ }
  }
  const finishTransition = (isOpen: boolean) => {
    if (isOpen) { setEntering(false); return }
    const next = destination.current
    if (!next) return
    destination.current = null
    // Finish the menu's focus lifecycle before the destination can accept input.
    button.current?.focus({ preventScroll: true })
    if (next === 'shortcuts') shortcuts()
    else if (section !== '/' + next) go('/' + next)
  }
  const labels = {
    news: t("What's new"), github: t('Star us on GitHub'), discord: t('Join Discord'), ios: t('iOS and Watch beta'),
    shortcuts: t('Keyboard shortcuts'), feedback: t('Send feedback'),
    'shared-links': t('Shared links'), trash: t('Trash'), settings: t('Settings'),
  }
  const glyphs = { news: Megaphone, ios: Smartphone, shortcuts: Keyboard, feedback: MessageCircle, 'shared-links': Link, trash: Trash2, settings: Settings }
  const shortcutKeys = { shortcuts: '⌘/', 'shared-links': undefined, trash: '⌘3', settings: '⌘,' }
  const rowDot = <span className="corner-row-dot" aria-hidden="true" />
  return <DirectionProvider direction={dirOf(language())}>
    <div className="workspace-corner">
      <Menu.Root modal={false} open={visible && open} highlightItemOnHover={!entering} onOpenChangeComplete={finishTransition} onOpenChange={next => {
        setOpen(next)
        setEntering(next)
        if (next) destination.current = null
      }}>
        <Tooltip.Root disabled={open}>
          <Menu.Trigger ref={button} data-testid="corner-menu-button" className="workspace-icon ghost-btn corner-trigger no-drag"
            aria-label={t('Help and settings')}
            render={<Tooltip.Trigger />}>
            <span aria-hidden="true"><CornerMark size={18} className="corner-brand" /></span>
          </Menu.Trigger>
          <ActionTooltipPopup label={t('Help and settings')} align="start" />
        </Tooltip.Root>
        <Menu.Portal>
          <Menu.Positioner side="top" align="start" sideOffset={8} collisionPadding={8} positionMethod="fixed" className="corner-position">
            <Menu.Popup aria-label={t('Yogurt menu')} data-testid="corner-menu" className="menu-entry workspace-menu corner-menu"
              data-suppress-hover={entering || undefined} onPointerMove={event => {
                if (entering && (event.movementX || event.movementY)) setEntering(false)
              }}
              finalFocus={destination.current ? false : undefined}>
              {cornerRows.map(id => {
                if (id === 'divider') return <Menu.Separator key={id} className="workspace-menu-divider" />
                const Icon = id === 'github' || id === 'discord' ? null : glyphs[id]
                const icon = Icon ? <Icon size={15} aria-hidden="true" /> : <span className={'corner-mark ' + id} aria-hidden="true" />
                if (id === 'shortcuts' || id === 'shared-links' || id === 'trash' || id === 'settings') {
                  const shortcut = shortcutKeys[id]
                  return <Menu.Item key={id} label={labels[id]} aria-label={labels[id]} data-testid={id === 'settings' ? 'settings-open' : 'corner-' + id}
                    aria-haspopup={id === 'settings' || id === 'shortcuts' ? 'dialog' : undefined}
                    aria-current={section === '/' + id ? 'page' : undefined} onClick={() => { destination.current = id; setOpen(false) }}>
                    {icon}<span>{labels[id]}</span>{shortcut && <kbd>{keys(shortcut)}</kbd>}
                  </Menu.Item>
                }
                const unreadNews = id === 'news' && unread
                return <Menu.LinkItem key={id} closeOnClick label={labels[id]} href={cornerLinks[id]} target="_blank" rel="noopener noreferrer"
                  aria-description={unreadNews ? t('New') : undefined} onClick={id === 'news' ? () => void rememberRelease() : undefined}>
                  {icon}<span>{labels[id]}</span>{unreadNews && rowDot}
                </Menu.LinkItem>
              })}
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
    </div>
  </DirectionProvider>
}
