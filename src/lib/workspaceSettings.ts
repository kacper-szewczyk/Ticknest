import { i18n } from '../i18n'
import type { WeekStart } from './dates'

export const WORKSPACE_NAME_MAX_LENGTH = 80

export type WorkspaceSettings = { name: string; weekStartsOn: WeekStart }

/** Returns the trimmed settings, or an error message when they would be rejected by the rules. */
export function validateWorkspaceSettings(
  settings: WorkspaceSettings,
): { ok: true; value: WorkspaceSettings } | { ok: false; error: string } {
  const name = settings.name.trim()
  if (!name) return { ok: false, error: i18n.t('workspaceSettings.nameRequired') }
  if (name.length > WORKSPACE_NAME_MAX_LENGTH) {
    return { ok: false, error: i18n.t('workspaceSettings.nameTooLong', { max: WORKSPACE_NAME_MAX_LENGTH }) }
  }
  if (settings.weekStartsOn !== 0 && settings.weekStartsOn !== 1) {
    return { ok: false, error: i18n.t('workspaceSettings.invalidWeekStart') }
  }
  return { ok: true, value: { name, weekStartsOn: settings.weekStartsOn } }
}
