import { afterEach, describe, expect, it, vi } from 'vitest'
import { isFeatureEnabled } from '../../src/lib/featureFlags'

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('isFeatureEnabled', () => {
  it('keeps budgets when the flag is empty', () => {
    vi.stubEnv('VITE_FEATURE_BUDGETS_ENABLED', '')
    expect(isFeatureEnabled('budgets')).toBe(true)
  })

  it('keeps budgets for true and any value other than false', () => {
    vi.stubEnv('VITE_FEATURE_BUDGETS_ENABLED', 'true')
    expect(isFeatureEnabled('budgets')).toBe(true)
    vi.stubEnv('VITE_FEATURE_BUDGETS_ENABLED', '0')
    expect(isFeatureEnabled('budgets')).toBe(true)
  })

  it('turns budgets off only for false', () => {
    vi.stubEnv('VITE_FEATURE_BUDGETS_ENABLED', 'false')
    expect(isFeatureEnabled('budgets')).toBe(false)
  })
})

describe('isFeatureEnabled for time off (off by default)', () => {
  it('stays off when the flag is unset or empty', () => {
    vi.stubEnv('VITE_FEATURE_TIME_OFF_ENABLED', '')
    expect(isFeatureEnabled('timeOff')).toBe(false)
  })

  it('stays off for any value other than true', () => {
    for (const value of ['false', '1', 'TRUE', 'yes']) {
      vi.stubEnv('VITE_FEATURE_TIME_OFF_ENABLED', value)
      expect(isFeatureEnabled('timeOff')).toBe(false)
    }
  })

  it('turns on only for true', () => {
    vi.stubEnv('VITE_FEATURE_TIME_OFF_ENABLED', 'true')
    expect(isFeatureEnabled('timeOff')).toBe(true)
  })
})

describe('isFeatureEnabled for the MCP server (off by default)', () => {
  it('stays off when the flag is unset or not true', () => {
    vi.stubEnv('VITE_FEATURE_MCP_ENABLED', '')
    expect(isFeatureEnabled('mcp')).toBe(false)
    vi.stubEnv('VITE_FEATURE_MCP_ENABLED', '1')
    expect(isFeatureEnabled('mcp')).toBe(false)
  })

  it('turns on only for true', () => {
    vi.stubEnv('VITE_FEATURE_MCP_ENABLED', 'true')
    expect(isFeatureEnabled('mcp')).toBe(true)
  })
})

describe('isFeatureEnabled for invoicing (off by default)', () => {
  it('stays off unless the flag is true', () => {
    for (const value of ['', 'false', '1', 'TRUE']) {
      vi.stubEnv('VITE_FEATURE_INVOICING_ENABLED', value)
      expect(isFeatureEnabled('invoicing')).toBe(false)
    }
    vi.stubEnv('VITE_FEATURE_INVOICING_ENABLED', 'true')
    expect(isFeatureEnabled('invoicing')).toBe(true)
  })
})

describe('isFeatureEnabled for Google Calendar suggestions (off by default)', () => {
  it('stays off unless the flag is true', () => {
    for (const value of ['', 'false', '1', 'TRUE']) {
      vi.stubEnv('VITE_FEATURE_CALENDAR_SUGGESTIONS_ENABLED', value)
      expect(isFeatureEnabled('calendarSuggestions')).toBe(false)
    }
    vi.stubEnv('VITE_FEATURE_CALENDAR_SUGGESTIONS_ENABLED', 'true')
    expect(isFeatureEnabled('calendarSuggestions')).toBe(true)
  })
})
