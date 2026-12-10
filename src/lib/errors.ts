import { i18n } from '../i18n'
import type serverErrorsEn from '../locales/serverErrors/en.json'
import { DEMO_SOURCE_URL } from './demo'

export type ServerErrorReason = keyof typeof serverErrorsEn

/**
 * The `details.reason` a Cloud Function sent with an expected failure, or null. Unlike serverErrorReason it does not
 * need the messages, so code that only compares reasons works before they load.
 */
export function sentErrorReason(error: unknown): string | null {
  const reason = ((error as { details?: unknown } | null)?.details as { reason?: unknown } | null | undefined)?.reason
  return typeof reason === 'string' ? reason : null
}

/**
 * The reason a Cloud Function sent with an expected failure (`details.reason`, see functions/src/errors.ts) and the
 * values for its message, or null for other errors, for reasons this version of the app does not know, and while the
 * messages are still loading (see src/i18n/serverErrorsNamespace.ts).
 */
export function serverErrorReason(
  error: unknown,
): { reason: ServerErrorReason; values: Record<string, unknown> } | null {
  const details = (error as { details?: unknown } | null)?.details
  if (!details || typeof details !== 'object') return null
  const { reason, ...values } = details as { reason?: unknown }
  if (typeof reason !== 'string' || !i18n.exists(reason, { ns: 'serverErrors' })) return null
  return { reason: reason as ServerErrorReason, values }
}

// Quota, rate-limit, and overload errors: Firestore codes have no prefix, callable Functions codes do.
const BUSY_CODES = new Set([
  'resource-exhausted',
  'unavailable',
  'functions/resource-exhausted',
  'functions/unavailable',
])

/** A message for the user in the active language. Unknown errors fall back to their own message. */
export function readableError(error: unknown): string {
  const { t } = i18n
  if (!(error instanceof Error)) return t('errors.generic')
  const server = serverErrorReason(error)
  if (server) return t(server.reason, { ...server.values, ns: 'serverErrors' })
  const code = 'code' in error ? String(error.code) : ''
  const messages: Record<string, () => string> = {
    'auth/email-already-in-use': () => t('errors.emailAlreadyInUse'),
    'auth/invalid-credential': () => t('errors.invalidCredential'),
    'auth/invalid-email': () => t('errors.invalidEmail'),
    'auth/network-request-failed': () => t('errors.networkRequestFailed'),
    'auth/weak-password': () => t('errors.weakPassword'),
    'auth/too-many-requests': () => t('errors.tooManyRequests'),
    'auth/user-disabled': () => t('errors.userDisabled'),
    'auth/unauthorized-domain': () => t('errors.unauthorizedDomain'),
    'auth/requires-recent-login': () => t('errors.requiresRecentLogin'),
    'auth/wrong-password': () => t('errors.wrongPassword'),
    'auth/missing-password': () => t('errors.missingPassword'),
    'auth/user-mismatch': () => t('errors.userMismatch'),
    'auth/popup-closed-by-user': () => t('errors.popupClosedByUser'),
    'auth/popup-blocked': () => t('errors.popupBlocked'),
    'auth/operation-not-allowed': () => t('errors.operationNotAllowed'),
    'auth/account-exists-with-different-credential': () => t('errors.accountExistsWithDifferentCredential'),
    'functions/internal': () => t('errors.functionsInternal'),
    'functions/not-found': () => t('errors.functionsNotFound'),
    'permission-denied': () => t('errors.permissionDenied'),
  }
  if (BUSY_CODES.has(code)) {
    return import.meta.env.VITE_DEMO_MODE === 'true' ? t('errors.busyDemo', { url: DEMO_SOURCE_URL }) : t('errors.busy')
  }
  const message = messages[code]
  if (message) return message()
  if (code.startsWith('auth/')) return t('errors.authFallback')
  return error.message
}
