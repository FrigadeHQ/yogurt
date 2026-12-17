import { globalShortcut } from 'electron'
import { isPreview } from './paths'

/**
 * A shortcut that works from any app; false when another app holds the keys. A preview registers nothing and says
 * it did: it must not take the keys of the Yogurt that is really in use.
 */
export const registerShortcut = (keys: string, pressed: () => void): boolean => isPreview() || globalShortcut.register(keys, pressed)
