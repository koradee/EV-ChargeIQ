const LOOPBACK_HOSTS = ["localhost", "127.0.0.1", "[::1]"]

/**
 * Accounts and the charging journal exist only in the Vite development build
 * opened from this machine. The backend enforces the same restriction; this
 * check only stops production builds from offering features that cannot work.
 */
export function isLocalDevelopment() {
  return import.meta.env.DEV && LOOPBACK_HOSTS.includes(window.location.hostname)
}
