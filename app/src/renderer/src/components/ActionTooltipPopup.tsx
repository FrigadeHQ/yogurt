import { Tooltip } from '@base-ui/react/tooltip'

export function ActionTooltipPopup({ label, shortcut, align = 'center', collisionPadding = 16, positionerClassName = '', multiline = false, wrap = false, container }: {
  label: string
  shortcut?: string
  align?: 'start' | 'center'
  collisionPadding?: number
  positionerClassName?: string
  multiline?: boolean
  /** a sentence: breaks into lines instead of running wide */
  wrap?: boolean
  container?: HTMLElement | null
}) {
  return <Tooltip.Portal container={container}>
    <Tooltip.Positioner side="top" align={align} sideOffset={multiline ? 8 : 6} collisionPadding={collisionPadding}
      className={`pointer-events-none z-[110] ${positionerClassName}`}>
      <Tooltip.Popup role="tooltip" render={(props, { open }) => <div {...props} aria-hidden={!open} inert={!open} />}
        className={multiline ? 'settings-tooltip' : `rounded-md border border-line bg-float px-2 py-1 text-xs text-ink shadow-[var(--shadow)] ${wrap ? 'w-max max-w-60' : 'whitespace-nowrap'}`}>
        {label}
        {shortcut && <span className="ms-1 text-muted">{' '}{shortcut}</span>}
        {multiline && <Tooltip.Arrow className="settings-tooltip-arrow" />}
      </Tooltip.Popup>
    </Tooltip.Positioner>
  </Tooltip.Portal>
}
