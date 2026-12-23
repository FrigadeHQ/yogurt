import { Menu } from '@base-ui/react/menu'
import type { DirectorySort } from '../../../shared/directorySort'
import { t } from '../../../shared/i18n'
import { ArrowDown, ArrowUp, Check, ChevronDown } from './Icons'

export function DirectorySortMenu({ companies, sort, onChange }: {
  companies: boolean; sort: DirectorySort; onChange(sort: DirectorySort): void
}) {
  const labels = { meetingCount: t('Meetings'), peopleCount: t('People'), lastMet: t('Last met'), name: t('Name') }
  const directions = { asc: t('Ascending'), desc: t('Descending') }
  const Arrow = sort.direction === 'desc' ? ArrowDown : ArrowUp
  const item = (value: string, label: string) => <Menu.RadioItem key={value} value={value} label={label}
    data-testid={'directory-sort-' + value} closeOnClick>
    <span className="flex-1">{label}</span><Menu.RadioItemIndicator><Check size={14} aria-hidden="true" /></Menu.RadioItemIndicator>
  </Menu.RadioItem>
  return <Menu.Root modal={false}>
    <Menu.Trigger className="ghost-btn directory-sort" data-testid="directory-sort">
      <span className="sr-only">{t('Sort')} </span>
      <Arrow size={15} aria-hidden="true" /><span className="truncate">{labels[sort.by]}</span>
      <span className="sr-only"> {directions[sort.direction]}</span><ChevronDown size={13} aria-hidden="true" />
    </Menu.Trigger>
    <Menu.Portal><Menu.Positioner align="end" sideOffset={5} className="ask-menu-positioner">
      <Menu.Popup className="menu-entry workspace-menu directory-sort-menu" aria-label={t('Sort')}>
        <Menu.RadioGroup value={sort.by} onValueChange={by => onChange({ by, direction: by === 'name' ? 'asc' : 'desc' })}>
          {Object.entries(labels).map(([by, label]) => (companies || by !== 'peopleCount') && item(by, label))}
        </Menu.RadioGroup>
        <Menu.Separator className="workspace-menu-divider" />
        <Menu.RadioGroup value={sort.direction} onValueChange={direction => onChange({ ...sort, direction })}>
          {Object.entries(directions).map(([direction, label]) => item(direction, label))}
        </Menu.RadioGroup>
      </Menu.Popup>
    </Menu.Positioner></Menu.Portal>
  </Menu.Root>
}
