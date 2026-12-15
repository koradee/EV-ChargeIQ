const LOOPBACK_HOSTS = ["localhost", "127.0.0.1", "[::1]"]

/** The Vite development build opened from this machine. */
export function isLocalDevelopment() {
  return import.meta.env.DEV && LOOPBACK_HOSTS.includes(window.location.hostname)
}

/**
 * Whether the UI offers accounts and the private journal.
 *
 * - Development builds: only on this machine (the backend's development
 *   gate has the same rule).
 * - Production builds: only if built with VITE_ACCOUNTS_ENABLED=true, to be
 *   set together with the backend's AUTH_PRODUCTION_ENABLED=true.
 *
 * This only decides what the UI offers. It is not a security boundary: the
 * backend enforces access on every request regardless of this flag.
 */
export function accountFeaturesEnabled() {
  if (import.meta.env.DEV) return isLocalDevelopment()
  return import.meta.env.VITE_ACCOUNTS_ENABLED === "true"
}
