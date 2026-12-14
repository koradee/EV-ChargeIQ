// Mirrors backend/app/services/auth/passwords.py: 15–128 characters counted
// after Unicode NFKC normalization, no composition rules, nothing trimmed.
export const PASSWORD_MIN = 15
export const PASSWORD_MAX = 128

export function passwordLength(password: string): number {
  return Array.from(password.normalize("NFKC")).length
}
