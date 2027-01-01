import { Tooltip } from '@base-ui/react/tooltip'
import { t } from '../../../shared/i18n'
import type { UpdateStatus } from '../../../shared/types'
import { ActionTooltipPopup } from './ActionTooltipPopup'
import { ArrowLeft, LoaderCircle } from './Icons'
import { restartReason, restartUpdate } from '../updateStatus'

export function RestartBar({ blocked, pending = false }: { blocked?: UpdateStatus['restartBlocked']; pending?: boolean }) {
  const reason = blocked && restartReason(blocked)
  const restarting = pending && !blocked
  const readyLabel = t('Restart to update'), pendingLabel = t('Restarting…')
  const button = <button type="button" className="sidebar-restart no-drag" data-testid="update-restart" disabled={restarting}
    data-alternate-label={restarting ? readyLabel : pendingLabel}
    aria-disabled={blocked ? true : undefined} aria-description={reason} onClick={() => blocked ? undefined : restartUpdate()}>
    <span aria-live="polite">{restarting ? pendingLabel : readyLabel}</span>
    <span className="sidebar-restart-arrow">
      {restarting ? <LoaderCircle size={18} className="animate-spin motion-reduce:animate-none" /> : <ArrowLeft size={18} className="ltr:-scale-x-100" />}
    </span>
  </button>
  return <div className="sidebar-update">
    <Tooltip.Root disabled={!reason} disableHoverablePopup>
      <Tooltip.Trigger closeOnClick={false} render={button} />
      {/* Leave room for Base UI's extra pixel when checking for collisions at the 10px sidebar inset. */}
      {reason && <ActionTooltipPopup label={reason} align="start" collisionPadding={8} positionerClassName="sidebar-restart-tooltip" wrap />}
    </Tooltip.Root>
  </div>
}
