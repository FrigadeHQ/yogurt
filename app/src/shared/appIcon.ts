// Icon names are proper names, like app and model names; keep them in every language.
export const APP_ICON_ALTERNATES = {
  sprout: 'Sprout', tiers: 'Tiers', ribbon: 'Ribbon',
  cultured: 'Cultured', alloy: 'Alloy', proof: 'Proof', dusk: 'Dusk', frost: 'Frost',
} as const
export type AppIcon = 'dynamic' | keyof typeof APP_ICON_ALTERNATES
export const isAppIcon = (value: unknown): value is AppIcon =>
  value === 'dynamic' || typeof value === 'string' && Object.hasOwn(APP_ICON_ALTERNATES, value)
export const appIconOf = (value: unknown): AppIcon => isAppIcon(value) ? value : 'dynamic'
/** Icons in a colour of their own, away from Yogurt's purple, black and white: beside them the accent reads as a stray second colour. */
const COLOURED: ReadonlySet<AppIcon> = new Set<AppIcon>(['sprout', 'ribbon'])
export const colouredAppIcon = (icon: AppIcon): boolean => COLOURED.has(icon)
