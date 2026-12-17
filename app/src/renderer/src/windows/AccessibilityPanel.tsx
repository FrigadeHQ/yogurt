import { useEffect } from 'react'
import { t } from '../../../shared/i18n'
import { X } from '../components/Icons'
import { AppIcon } from '../components/Logo'

/** The whole instruction, including the icon, is the drag source. Settings also has a keyboard-accessible + button. */
export function AccessibilityPanel() {
  useEffect(() => {
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') window.close() }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [])
  return (
    <div data-testid="accessibility-panel" className="flex h-full items-center gap-2.5 bg-float px-3">
      <div draggable className="call-prompt-heading h-full cursor-grab select-none active:cursor-grabbing"
        onDragStart={e => { e.preventDefault(); window.yogurt.permissions.dragApplication() }}>
        <AppIcon onboarding className="call-prompt-icon pointer-events-none" />
        <div className="min-w-0 flex-1">
          <p className="call-prompt-label">{t('Turn on Yogurt')}</p>
          <p className="text-pretty text-xs leading-[18px] text-muted">{t('If it’s missing, drag the icon into the list.')}</p>
        </div>
      </div>
      <button type="button" aria-label={t('Close')} onClick={() => window.close()} className="ghost-btn workspace-icon">
        <X size={16} aria-hidden="true" />
      </button>
    </div>
  )
}
