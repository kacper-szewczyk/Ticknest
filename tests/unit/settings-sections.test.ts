import { describe, expect, it } from 'vitest'
import {
  DEFAULT_SETTINGS_SECTION,
  resolveSettingsSection,
  settingsSectionFromHash,
  visibleSettingsSections,
} from '../../src/lib/settingsSections'

describe('visibleSettingsSections', () => {
  it('shows every sub-page to a manager with integrations', () => {
    expect(visibleSettingsSections({ seesAllEntries: true, hasIntegrations: true })).toEqual([
      'profile',
      'workspace',
      'integrations',
      'import',
    ])
  })

  it('hides the import from members and Integrations when none is offered', () => {
    expect(visibleSettingsSections({ seesAllEntries: false, hasIntegrations: false })).toEqual(['profile', 'workspace'])
  })
})

describe('resolveSettingsSection', () => {
  const memberSections = visibleSettingsSections({ seesAllEntries: false, hasIntegrations: true })

  it('opens the requested sub-page when the user can see it', () => {
    expect(resolveSettingsSection('integrations', memberSections)).toBe('integrations')
  })

  it('falls back to Profile when none is asked for, or the user cannot see it', () => {
    expect(DEFAULT_SETTINGS_SECTION).toBe('profile')
    expect(resolveSettingsSection(null, memberSections)).toBe('profile')
    expect(resolveSettingsSection('import', memberSections)).toBe('profile')
  })
})

describe('settingsSectionFromHash', () => {
  it('reads the sub-page after #settings/', () => {
    expect(settingsSectionFromHash('#settings/integrations')).toBe('integrations')
    expect(settingsSectionFromHash('#settings/import?x=1')).toBe('import')
  })

  it('ignores other views, a missing sub-page and unknown ones', () => {
    expect(settingsSectionFromHash('#settings')).toBeNull()
    expect(settingsSectionFromHash('#settings/billing')).toBeNull()
    expect(settingsSectionFromHash('#reports/import')).toBeNull()
    expect(settingsSectionFromHash('')).toBeNull()
  })
})
