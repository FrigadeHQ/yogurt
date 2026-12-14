import { Tooltip } from '@base-ui/react/tooltip'

export function ActionTooltipPopup({ label, align = 'center', multiline = false }: { label: string; align?: 'start' | 'center'; multiline?: boolean }) {
  return <Tooltip.Portal>
    <Tooltip.Positioner side="top" align={align} sideOffset={multiline ? 8 : 6} collisionPadding={16} className={multiline ? 'z-[110]' : 'z-[80]'}>
      <Tooltip.Popup role="tooltip" render={(props, { open }) => <div {...props} aria-hidden={!open} inert={!open} />}
        className={multiline ? 'settings-tooltip' : 'rounded-md border border-line bg-float px-2 py-1 text-xs text-ink shadow-[var(--shadow)] whitespace-nowrap'}>
        {label}
        {multiline && <Tooltip.Arrow className="settings-tooltip-arrow" />}
      </Tooltip.Popup>
    </Tooltip.Positioner>
  </Tooltip.Portal>
}
