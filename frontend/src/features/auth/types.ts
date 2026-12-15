// Matches backend/app/schemas/auth.py (UserRead / CurrentUserResponse).
export type AuthUser = {
  id: string
  email: string
  email_verified_at: string | null
  created_at: string
}

/** Why the user is no longer signed in, when the app knows. */
export type SignedOutReason = "expired" | "signed_out" | "password_changed" | "account_deleted"

export type AuthState =
  /** Production build or non-local host: accounts are not offered and no request is made. */
  | { status: "unavailable" }
  | { status: "loading" }
  | { status: "anonymous"; reason?: SignedOutReason }
  | { status: "authenticated"; user: AuthUser }
  /** The backend answered 403 auth_api_disabled. */
  | { status: "disabled" }
  /** The sign-in state could not be checked (network, 503, malformed reply). Never treated as signed out. */
  | { status: "error"; message: string }
