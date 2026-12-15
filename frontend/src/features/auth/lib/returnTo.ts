/**
 * Where to go after signing in. Only an exact match from this allowlist of
 * internal routes is accepted, so external URLs ("https://…", "//host",
 * "/\\host", encoded variants), query strings and auth pages (which would
 * loop) all fall back to the default.
 */
export const DEFAULT_RETURN_PATH = "/sessions"
const ALLOWED_RETURN_PATHS = new Set(["/", "/stations", "/planner", "/sessions", "/account"])

export function safeReturnPath(value: unknown): string {
  return typeof value === "string" && ALLOWED_RETURN_PATHS.has(value) ? value : DEFAULT_RETURN_PATH
}

/** Router state `{ from }` first (in-app redirects), then `?returnTo=` (shareable links). */
export function readReturnPath(state: unknown, search: string): string {
  if (state && typeof state === "object" && "from" in state && typeof state.from === "string") {
    return safeReturnPath(state.from)
  }
  return safeReturnPath(new URLSearchParams(search).get("returnTo"))
}

const REDIRECT_REASONS = ["expired", "password_changed", "account_deleted"] as const
export type RedirectReason = typeof REDIRECT_REASONS[number]

export function readRedirectReason(state: unknown): RedirectReason | null {
  if (!state || typeof state !== "object" || !("reason" in state)) return null
  return REDIRECT_REASONS.find(reason => reason === state.reason) ?? null
}
