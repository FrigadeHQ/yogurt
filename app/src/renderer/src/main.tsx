import { RendererGuard, RendererFailureTest } from './components/RendererGuard'
import { installNoteLifecycle } from './noteLifecycle'
import { installRendererErrors } from './rendererErrors'
import { installFocusNavigation } from './focusNavigation'
import { installScrollActivity } from './scrollActivity'
import { StrictMode } from 'react'
import { Tooltip } from '@base-ui/react/tooltip'
import { createRoot } from 'react-dom/client'
import './styles.css'
import './workspace.css'
import './sharing.css'
import './announcements.css'
import './setup.css'
import { App } from './App'
import { Prompt } from './windows/Prompt'
import { Widget } from './windows/Widget'
import { Dictation } from './windows/Dictation'
import { AccessibilityPanel } from './windows/AccessibilityPanel'
import { applyLanguage, useLanguage } from './i18n'
import { applyAppIcon } from './appIcon'

// The floating panels use the same page and appearance as the main window.
const Which = location.hash === '#prompt' ? Prompt : location.hash === '#widget' ? Widget : location.hash === '#dictation' ? Dictation
  : location.hash === '#accessibility' ? AccessibilityPanel : App
document.documentElement.classList.toggle('main-window', Which === App)
document.documentElement.classList.toggle('dictation', Which === Dictation)
// Windows and Linux: the system's window buttons over the top right, no traffic lights (workspace.css)
if (window.yogurt.platform !== 'darwin') document.documentElement.dataset.chrome = 'overlay'
installRendererErrors()
if (Which === App) { installFocusNavigation(document); installScrollActivity(document); installNoteLifecycle() }
// everything re-renders in a newly picked language, in every window at once
function Page() { useLanguage(); return <Which /> }
const render = () => createRoot(document.getElementById('root')!).render(<StrictMode><RendererGuard><Tooltip.Provider delay={500}><RendererFailureTest><Page /></RendererFailureTest></Tooltip.Provider></RendererGuard></StrictMode>)
window.yogurt.settings.onLanguage(applyLanguage)
window.yogurt.settings.onAppIcon(applyAppIcon)
// the interface language first, so no window flashes English (or the wrong direction), and the picked icon, so no card flashes the default tile
window.yogurt.settings.get().then((s) => { applyAppIcon(s.appIcon); applyLanguage(s.locale) }, () => {}).finally(render)
