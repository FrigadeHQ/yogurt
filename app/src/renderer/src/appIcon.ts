import { useSyncExternalStore } from 'react'
import tile from '../../../build/icons/128x128.png'
import { appIconOf, type AppIcon } from '../../shared/appIcon'

const images = import.meta.glob<string>('./assets/app-icons/*.png', { eager: true, query: '?url', import: 'default' })
/** A picture from the icon set, by its file name. */
export const appIconImage = (name: string) => images[`./assets/app-icons/${name}.png`]

let chosen: AppIcon = 'dynamic'
const listeners = new Set<() => void>()
/** The icon picked in Settings: known before a window's first render, then kept current in every open window. */
export function applyAppIcon(value: unknown) {
  const next = appIconOf(value)
  if (next === chosen) return
  chosen = next
  for (const l of listeners) l()
}
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } }
const current = () => chosen
/** Re-renders when the icon changes */
export const useAppIcon = () => useSyncExternalStore(subscribe, current, current)

/** The tile on Yogurt's own cards. Dynamic keeps its light and dark tiles; a picked icon is one picture in both. */
export const appTile = (icon: AppIcon, dark: boolean): string =>
  icon === 'dynamic' ? dark ? './prompt-icon-dark.png' : tile : appIconImage(icon)
