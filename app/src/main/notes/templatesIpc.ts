import { randomUUID } from 'node:crypto'
import { BrowserWindow, ipcMain } from 'electron'
import { t } from '../../shared/i18n'
import { BUILT_IN_TEMPLATES, builtInTemplate, canDelete, checkTemplate, MAX_TEMPLATES, savedTemplates, templatesOf, type SavedTemplate, type Template, type TemplateSaved } from '../../shared/summaryTemplates'
import { loadSettings, updateSettings } from '../settings'

/**
 * Settings → Summary options: the summary templates, kept in settings.json. A change counts from the next summary on; the
 * ones already written stay as they are until the person has them written again.
 */
export function hookTemplates(d: { settingsFile: string }) {
  // read for every line of a summary being written, so kept here rather than read from the file each time
  let templates = templatesOf(loadSettings(d.settingsFile).summaryTemplates)
  const keep = (next: Template[]) => {
    const saved = savedTemplates(next)
    updateSettings(d.settingsFile, { summaryTemplates: saved.length ? saved : undefined })
    templates = templatesOf(saved)
    for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('templates:changed', templates)
    return templates
  }
  ipcMain.handle('templates:list', () => templates)
  ipcMain.handle('templates:save', (_e, input: unknown): TemplateSaved => {
    const { template, problem } = checkTemplate(input, templates, t)
    if (!template) return { problem }
    const id = template.id || randomUUID(), saved = { ...template, id }
    return { id, templates: keep(template.id ? templates.map((x) => (x.id === id ? saved : x)) : [...templates, saved]) }
  })
  ipcMain.handle('templates:delete', (_e, id: unknown) => {
    return templates.some((x) => x.id === id && canDelete(x.id)) ? keep(templates.filter((x) => x.id !== id)) : templates
  })
  ipcMain.handle('templates:reset', (_e, id: unknown) => {
    const was = typeof id === 'string' ? builtInTemplate(id) : undefined
    return was ? keep(templates.map((x) => (x.id === id ? was : x))) : templates
  })
  // brings back only the deleted built-in ones, as they came; MAX_TEMPLATES is for the person's own, so there is always room
  ipcMain.handle('templates:restore-defaults', () =>
    keep([...BUILT_IN_TEMPLATES.map((x) => templates.find((y) => y.id === x.id) ?? x), ...templates.filter((x) => x.custom)]))
  return {
    list: (): readonly Template[] => templates,
    /** what a backup takes along; nothing when every template is as it came */
    saved(): SavedTemplate[] | undefined { const saved = savedTemplates(templates); return saved.length ? saved : undefined },
    /** the templates of a backup, without the built-in ones deleted there: ones changed or made here stand, and ones deleted here stay deleted */
    restore(saved: unknown[]) {
      const theirs = templatesOf(saved), mine = templates.filter((x) => x.custom)
      const added = theirs.filter((x) => x.custom && !mine.some((y) => y.id === x.id)).slice(0, Math.max(0, MAX_TEMPLATES - mine.length))
      keep([...templates.flatMap((x) => (x.custom || x.changed ? [x] : theirs.filter((y) => y.id === x.id))), ...added])
    },
  }
}
