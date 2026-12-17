import { ActionTooltip } from './ActionTooltip'
import type { ButtonHTMLAttributes } from 'react'

export function RecordingAction({ label, ...button }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return <ActionTooltip><button type="button" {...button} aria-label={label} /></ActionTooltip>
}
