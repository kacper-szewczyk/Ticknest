/** The sub-pages of Settings, and which of them the signed-in user sees. */
export type SettingsSection = 'profile' | 'workspace' | 'integrations' | 'import'

export const SETTINGS_SECTIONS: readonly SettingsSection[] = ['profile', 'workspace', 'integrations', 'import']

/** Where Settings opens when no sub-page, or one the user cannot see, is asked for. */
export const DEFAULT_SETTINGS_SECTION: SettingsSection = 'profile'

export type SettingsAccess = {
  /** Owners and managers, who may import other people's time. */
  seesAllEntries: boolean
  /** True when at least one integration (Google Calendar, invoicing, connected apps) is offered to this user. */
  hasIntegrations: boolean
}

export function isSettingsSection(value: string): value is SettingsSection {
  return (SETTINGS_SECTIONS as readonly string[]).includes(value)
}

/** The sub-pages that have something on them for this user, in tab order. */
export function visibleSettingsSections(access: SettingsAccess): SettingsSection[] {
  return SETTINGS_SECTIONS.filter((section) => {
    if (section === 'integrations') return access.hasIntegrations
    if (section === 'import') return access.seesAllEntries
    return true
  })
}

/** The sub-page to show: the requested one when the user can see it, otherwise the default one. */
export function resolveSettingsSection(
  requested: SettingsSection | null,
  visible: readonly SettingsSection[],
): SettingsSection {
  return requested && visible.includes(requested) ? requested : DEFAULT_SETTINGS_SECTION
}

/** Reads the sub-page from a hash such as `#settings/integrations`; null when there is none or it is unknown. */
export function settingsSectionFromHash(hash: string): SettingsSection | null {
  const [view, section] = hash.replace(/^#/, '').split('?')[0].split('/')
  return view === 'settings' && section && isSettingsSection(section) ? section : null
}
