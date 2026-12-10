import { HttpsError } from 'firebase-functions/v2/https'
import { errorMessage, type ErrorReason, type ErrorValues } from './errorMessages'

export { ERROR_MESSAGES, type ErrorReason, type ErrorValues } from './errorMessages'

export type CallableErrorCode = ConstructorParameters<typeof HttpsError>[0]

/** An expected callable failure, carrying `details.reason` so the web app can translate it. */
export function appError(code: CallableErrorCode, reason: ErrorReason, values: ErrorValues = {}): HttpsError {
  return new HttpsError(code, errorMessage(reason, values), { ...values, reason })
}
