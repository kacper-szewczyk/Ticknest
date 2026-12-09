// Cloud Functions send `details.reason` with expected failures; the web app shows them in the user's language.
import { afterEach, describe, expect, it } from 'vitest'
import { ERROR_MESSAGES, appError } from '../../functions/src/errors'
import { changeAppLanguage } from '../../src/i18n'
import { readableError, serverErrorReason } from '../../src/lib/errors'
import en from '../../src/locales/en.json'

/** What the Firebase client SDK throws for a failed callable: the HttpsError's code, message and details. */
function callableFailure(...args: Parameters<typeof appError>): Error {
  const error = appError(...args)
  return Object.assign(new Error(error.message), { code: `functions/${error.code}`, details: error.details })
}

describe('server error reasons', () => {
  afterEach(async () => {
    await changeAppLanguage('en', { remember: false })
  })

  it('has an English message in the app for every reason, worded as the function sends it', () => {
    expect(en.serverErrors).toEqual(ERROR_MESSAGES)
  })

  it('sends the reason and the placeholder values, with the English message as a fallback', () => {
    const error = appError('invalid-argument', 'budgetTooLong', { max: 731 })
    expect(error.message).toBe('A budget can span at most 731 days.')
    expect(error.details).toEqual({ reason: 'budgetTooLong', max: 731 })
  })

  it('shows the reason in the active language', async () => {
    const failure = callableFailure('invalid-argument', 'budgetTooLong', { max: 731 })
    expect(readableError(failure)).toBe('A budget can span at most 731 days.')
    await changeAppLanguage('pl', { remember: false })
    expect(readableError(failure)).toBe('Budżet może obejmować najwyżej 731 dni.')
    await changeAppLanguage('es', { remember: false })
    expect(readableError(callableFailure('permission-denied', 'budgetsNotAllowed'))).toBe(
      'Solo el propietario y los gestores del espacio de trabajo pueden gestionar presupuestos.',
    )
  })

  it('falls back to the message for reasons this version of the app does not know', () => {
    const failure = Object.assign(new Error('Something new went wrong.'), {
      code: 'functions/failed-precondition',
      details: { reason: 'somethingNew' },
    })
    expect(serverErrorReason(failure)).toBeNull()
    expect(readableError(failure)).toBe('Something new went wrong.')
  })
})
