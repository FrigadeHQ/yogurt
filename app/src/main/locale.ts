import { app } from 'electron'
import { regionTag } from '../shared/dates'
import { matchLocale } from '../shared/i18n'

let region: string | undefined
/** The computer's region, whatever the app's language: Ask, the command bar and its search all start the week and order
 * numeric dates by it. Read once, as the window is given it when it opens (preload), so they can't disagree. */
export const regionLocale = () => region ??= regionTag(app.getSystemLocale()) ?? app.getLocale()

/** The computer's language, among Yogurt's. YOGURT_SYSTEM_LANGUAGES stands in for the computer's list (tests) */
export const systemLocale = () => matchLocale(process.env.YOGURT_SYSTEM_LANGUAGES?.split(',') ?? app.getPreferredSystemLanguages())
