import { Fragment, type ComponentProps, type ReactNode, type RefObject } from 'react'
import { Select } from '@base-ui/react/select'
import { DirectionProvider } from '@base-ui/react/direction-provider'
import { dirOf, language } from '../../../shared/i18n'
import { Check, ChevronDown } from './Icons'

// Rows, titles and groups share the settings-* styles; these keep repeated state and action markup consistent.
export function SettingsStatus({ className = '', ...props }: ComponentProps<'div'>) {
  return <div role="status" {...props} className={`settings-status ${className}`} />
}

export function SettingsActions({ className = '', ...props }: ComponentProps<'div'>) {
  return <div {...props} className={`settings-actions ${className}`} />
}

export function SettingsDisclosure({ children, className = '', ...props }: ComponentProps<'button'>) {
  return <button type="button" {...props} className={`settings-row settings-disclosure ${className}`}>
    {children}<span className="settings-row-arrow"><ChevronDown size={16} aria-hidden="true" /></span>
  </button>
}

export function SettingsSelect({ value, items, onValueChange, display, triggerRef, onOpenChange, onClosed, finalFocus, ...props }: {
  value: string
  items: { value: string; label: ReactNode; disabled?: boolean; lang?: string; divider?: boolean }[]
  onValueChange(value: string): void
  display?: ReactNode
  triggerRef?: RefObject<HTMLButtonElement | null>
  onOpenChange?(open: boolean): void
  onClosed?(): void
  finalFocus?: ComponentProps<typeof Select.Popup>['finalFocus']
} & Omit<ComponentProps<'button'>, 'value' | 'onChange' | 'children'>) {
  return <DirectionProvider direction={dirOf(language())}>
    <Select.Root value={items.some(item => item.value === value) ? value : null} items={items} disabled={props.disabled}
      onValueChange={next => { if (next !== null) onValueChange(next) }} onOpenChange={onOpenChange} onOpenChangeComplete={open => { if (!open) onClosed?.() }}>
      <span className="settings-select-wrap">
        <Select.Trigger {...props} ref={triggerRef} className="settings-select">
          <Select.Value>{display}</Select.Value><ChevronDown size={14} aria-hidden="true" />
        </Select.Trigger>
      </span>
      <Select.Portal>
        <Select.Positioner sideOffset={4} align="end" alignItemWithTrigger={false} collisionPadding={16} className="settings-select-positioner">
          <Select.Popup className="settings-dropdown-popup" finalFocus={finalFocus}>
            <Select.List>
              {items.map(item => <Fragment key={item.value}>
                {item.divider && <div role="separator" className="settings-select-divider" />}
                <Select.Item value={item.value} disabled={item.disabled} className="settings-select-option" lang={item.lang}>
                  <Select.ItemText>{item.label}</Select.ItemText>
                  <Select.ItemIndicator><Check size={14} aria-hidden="true" /></Select.ItemIndicator>
                </Select.Item>
              </Fragment>)}
            </Select.List>
          </Select.Popup>
        </Select.Positioner>
      </Select.Portal>
    </Select.Root>
  </DirectionProvider>
}
