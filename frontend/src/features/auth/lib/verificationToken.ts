// Backend tokens are secrets.token_urlsafe(32): exactly 43 base64url characters.
const TOKEN = /^[A-Za-z0-9_-]{43}$/

/** Read `#token=…` from a URL fragment. Anything else is treated as no token. */
export function readVerificationToken(hash: string): string | null {
  if (!hash.startsWith("#")) return null
  const value = new URLSearchParams(hash.slice(1)).get("token")
  return value && TOKEN.test(value) ? value : null
}
