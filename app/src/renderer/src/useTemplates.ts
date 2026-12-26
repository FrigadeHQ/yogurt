import { useEffect, useState } from 'react'
import { BUILT_IN_TEMPLATES, type Template } from '../../shared/summaryTemplates'

/** what was last heard, so a note opened later names its template at once */
let known: readonly Template[] = BUILT_IN_TEMPLATES

/** Every summary template, kept up with Settings → Summary options */
export function useTemplates(): readonly Template[] {
  const [templates, setTemplates] = useState(known)
  useEffect(() => {
    let current = true
    const show = (next: readonly Template[]) => { known = next; setTemplates(next) }
    const off = window.yogurt.templates.onChange((next) => { current = false; show(next) })
    void window.yogurt.templates.list().then((next) => { if (current) show(next) }, () => {})
    return () => { current = false; off() }
  }, [])
  return templates
}
