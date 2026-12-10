import { describe, expect, it } from 'vitest'
import { testIdProps } from '../../src/lib/testIds'

describe('testIdProps', () => {
  it('names the element, with any extra data attributes', () => {
    expect(testIdProps('entry-editor')).toEqual({ 'data-testid': 'entry-editor' })
    expect(testIdProps('catalog-editor', { 'data-mode': 'new' })).toEqual({
      'data-testid': 'catalog-editor',
      'data-mode': 'new',
    })
  })
})
