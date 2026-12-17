import { useLayoutEffect, useRef, useState } from 'react'

const timing = { id: 'workspace-slide', duration: 200, easing: 'cubic-bezier(.22,1,.36,1)' }

/** Follow the reading line, including the library's responsive gutters and maximum width.
 * Move the page as a unit so the work doesn't grow with the number of rows. */
function positions(root: HTMLElement, before: boolean) {
  const rtl = root.matches(':dir(rtl)')
  const start = rtl ? 'right' : 'left', end = rtl ? 'left' : 'right'
  const result = new Map<HTMLElement, number>()
  const controls = '.workspace-sidebar, .home-agenda-panel, #workspace-agenda-actions, .workspace-toolbar > *'
  for (const el of root.querySelectorAll<HTMLElement>(controls)) {
    const box = el.getBoundingClientRect()
    if (box.width) result.set(el, box[el.classList.contains('workspace-breadcrumb') ? start : end])
  }
  const page = root.querySelector<HTMLElement>('.workspace-page')!
  const anchor = page.querySelector('.native-library > :first-child, .note-properties')
  const bounds = page.getBoundingClientRect()
  const x = anchor ? anchor.getBoundingClientRect()[start] : bounds.left + bounds.width / 2
  result.set(page, x)
  // Heading actions travel relative to the moving page. Search appears only
  // when the sidebar folds, so use its heading's end when it has no box yet.
  const actions = page.querySelector<HTMLElement>('.library-page-heading > :last-child:not(:first-child)')
  if (actions) {
    const box = actions.getBoundingClientRect()
    const edge = box.width ? box[end] : actions.parentElement!.getBoundingClientRect()[end]
    if (box.width || before) result.set(actions, edge - x)
  }
  return result
}

/** Capture only an explicit toggle. The layout effect runs after both columns
 * have committed, before paint. A reversal samples the current visual positions
 * before the previous effect's cleanup cancels its translations. */
export function useWorkspaceMotion(route: string, jump: { at: number } | undefined, collapsed: boolean, width: number) {
  const root = useRef<HTMLDivElement>(null)
  const pending = useRef<Map<HTMLElement, number> | null>(null)
  const [toggle, setToggle] = useState<{ panel: 'sidebar' | 'agenda' }>()
  const prepare = (animate: boolean, panel: 'sidebar' | 'agenda' = 'agenda') => {
    if (!root.current) return
    pending.current = animate && !window.matchMedia('(prefers-reduced-motion: reduce)').matches ? positions(root.current, true) : null
    setToggle({ panel })
  }
  useLayoutEffect(() => {
    const workspace = root.current, before = pending.current
    pending.current = null
    if (!workspace || !before || !toggle) return
    workspace.dataset.panelMotion = toggle.panel
    const after = positions(workspace, false)
    const animations: Animation[] = []
    for (const [el, x] of before) {
      const end = after.get(el)
      if (end === undefined || x === end) continue
      animations.push(el.animate([{ translate: `${x - end}px` }, { translate: '0px' }], timing))
    }
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
    const stop = () => {
      delete workspace.dataset.panelMotion
      for (const animation of animations) {
        animation.onfinish = null
        animation.cancel()
      }
      reduced.removeEventListener('change', stop)
      window.removeEventListener('resize', stop)
    }
    if (!animations.length) { stop(); return }
    animations[0].onfinish = stop
    reduced.addEventListener('change', stop)
    window.addEventListener('resize', stop)
    return stop
  }, [toggle, route, jump, collapsed, width])
  return { root, prepare }
}
