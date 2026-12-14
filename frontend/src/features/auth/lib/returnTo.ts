/**
 * Where to go after signing in. Only an exact match from this allowlist of
 * internal routes is accepted, so external URLs ("https://…", "//host",
 * "/\\host", encoded variants), query strings and auth pages (which would
 * loop) all fall back to the default.
 */
export const DEFAULT_RETURN_PATH = "/sessions"
const ALLOWED_RETURN_PATHS = new Set(["/", "/stations", "/planner", "/sessions"])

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

export function readRedirectReason(state: unknown): "expired" | null {
  return state && typeof state === "object" && "reason" in state && state.reason === "expired" ? "expired" : null
}
