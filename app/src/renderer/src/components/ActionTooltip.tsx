import { Tooltip } from '@base-ui/react/tooltip'
import { useLayoutEffect, useRef, useState, type ReactElement } from 'react'
import { ActionTooltipPopup } from './ActionTooltipPopup'

/** label: said in place of the action's name, and while its text shows too (why the control stands still) */
export function ActionTooltip({ children, visibleText, shortcut, label, wrap }: { children: ReactElement<{ 'aria-label': string }>; visibleText?: string; shortcut?: string; label?: string; wrap?: boolean }) {
  const trigger = useRef<HTMLElement>(null)
  const [textVisible, setTextVisible] = useState(!!visibleText)
  const [container, setContainer] = useState<HTMLElement>()
  useLayoutEffect(() => {
    const text = visibleText && trigger.current?.querySelector(visibleText)
    if (!text) return
    const measure = () => {
      const { width, height } = text.getBoundingClientRect()
      setTextVisible(width > 1 && height > 1)
    }
    const observer = new ResizeObserver(measure)
    observer.observe(text); measure()
    return () => observer.disconnect()
  }, [visibleText])
  return <Tooltip.Root disabled={textVisible && !label} disableHoverablePopup onOpenChange={(open, event) => {
    if (open) setContainer(event.trigger?.closest('dialog') ?? undefined)
  }}>
    <Tooltip.Trigger ref={(element: HTMLElement | null) => { trigger.current = element }} render={children} />
    <ActionTooltipPopup label={label ?? children.props['aria-label']} shortcut={shortcut} wrap={wrap} container={container} />
  </Tooltip.Root>
}
