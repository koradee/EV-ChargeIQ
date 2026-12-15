import { ApiError, describeRetryAfter } from "@/lib/http"

export type AuthAction = "check" | "login" | "register" | "verify" | "resend" | "logout" | "forgot" | "reset" | "change" | "delete"

export type AuthProblem = {
  message: string
  /** Which form field the problem belongs to, if any. */
  field?: "email" | "password" | "current" | "confirmation"
  /** The account exists but its email address is not verified yet. */
  needsVerification?: boolean
  /** The verification token was rejected and cannot be retried. */
  tokenRejected?: boolean
  /** Accounts are switched off on this backend. */
  disabled?: boolean
  /** The session is no longer valid (expired, revoked, or the account changed). */
  signedOut?: boolean
}

export const ORIGIN_HINT = "Open the app at its configured local address (http://localhost:5173 by default) and try again."

/** Map an API failure to a short, safe message. Never includes server text or user input. */
export function describeAuthError(error: unknown, action: AuthAction): AuthProblem {
  if (!(error instanceof ApiError)) return { message: "Something went wrong. Try again." }
  if (error.kind === "network") return { message: "We couldn't reach EV ChargeIQ. Check that the local backend is running, then try again." }
  if (error.kind === "malformed") return { message: "The server sent an unexpected response. Try again." }
  const { status, code } = error
  if (status === 429) return { message: `Too many attempts. For your security, try again ${describeRetryAfter(error.retryAfterSeconds)}.` }
  if (status === 403 && code === "email_verification_required") {
    return { message: "Verify your email address before signing in. Check your inbox for the link, or send a new one.", needsVerification: true }
  }
  if (status === 403 && code === "csrf_rejected") return { message: `This request was blocked by cross-site protection. ${ORIGIN_HINT}` }
  if (status === 403) return { message: "Accounts are turned off on this backend.", disabled: true }
  if (status === 400 && action === "verify") {
    return { message: "This verification link is invalid, has expired, or was already used.", tokenRejected: true }
  }
  if (status === 400 && code === "invalid_reset_token") {
    return { message: "This password reset link is invalid, has expired, or was already used.", tokenRejected: true }
  }
  if (status === 400 && code === "current_password_incorrect") return { message: "Your current password is incorrect.", field: "current" }
  if (status === 409) return { message: "Your account changed while this was in progress. Sign in again.", signedOut: true }
  if (status === 401 && action === "login") return { message: "Email or password is incorrect." }
  if (status === 401) return { message: "Your session has ended. Sign in again.", signedOut: true }
  if (status === 422) {
    if (code === "invalid_email") return { message: "Enter a valid email address.", field: "email" }
    if (code === "password_too_short") return { message: "Use at least 15 characters.", field: "password" }
    if (code === "password_too_long") return { message: "Use 128 characters or fewer.", field: "password" }
    if (code === "password_too_common") return { message: "This password is too common or too predictable. Choose a different one.", field: "password" }
    if (code === "password_unchanged") return { message: "Choose a password different from your current one.", field: "password" }
    if (code === "deletion_not_confirmed") return { message: 'Type "DELETE" to confirm.', field: "confirmation" }
    return { message: "Check the details you entered and try again." }
  }
  if (status === 503 && code === "auth_busy") {
    return { message: `The service is busy right now. Try again ${describeRetryAfter(error.retryAfterSeconds)}.` }
  }
  if (status === 503) return { message: "Accounts are temporarily unavailable. Try again shortly." }
  return { message: "Something went wrong. Try again." }
}
