/**
 * Typed client for the backend's /api/auth endpoints (backend/app/api/auth.py).
 * Uses the shared same-origin helper: HttpOnly cookie, CSRF header on POST,
 * no caching. Passwords and tokens are only ever sent in request bodies and
 * are never stored, logged or returned to callers.
 */
import { ApiError, apiRequest } from "@/lib/http"
import type { AuthUser } from "@/features/auth/types"

const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function malformed(): ApiError {
  return new ApiError("malformed", 200)
}

function isTimestamp(value: unknown): value is string {
  return typeof value === "string" && ISO_TIMESTAMP.test(value) && Number.isFinite(Date.parse(value))
}

export function readUser(data: unknown): AuthUser {
  if (!data || typeof data !== "object" || !("user" in data)) throw malformed()
  const user = data.user
  if (!user || typeof user !== "object") throw malformed()
  const { id, email, email_verified_at: verifiedAt, created_at: createdAt } = user as Record<string, unknown>
  if (
    typeof id !== "string" || !UUID.test(id)
    || typeof email !== "string" || email.length < 3 || email.length > 254 || !email.includes("@")
    || !(verifiedAt === null || isTimestamp(verifiedAt))
    || !isTimestamp(createdAt)
  ) throw malformed()
  return { id, email, email_verified_at: verifiedAt, created_at: createdAt }
}

function expectStatus(data: unknown, status: string) {
  if (!data || typeof data !== "object" || !("status" in data) || data.status !== status) throw malformed()
}

export async function getCurrentUser(signal?: AbortSignal): Promise<AuthUser> {
  return readUser(await apiRequest("/api/auth/me", { signal }))
}

export async function login(email: string, password: string, signal?: AbortSignal): Promise<AuthUser> {
  return readUser(await apiRequest("/api/auth/login", { method: "POST", body: { email, password }, signal }))
}

export async function register(email: string, password: string, signal?: AbortSignal): Promise<void> {
  expectStatus(await apiRequest("/api/auth/register", { method: "POST", body: { email, password }, signal }), "accepted")
}

export async function verifyEmail(token: string, signal?: AbortSignal): Promise<void> {
  expectStatus(await apiRequest("/api/auth/verify-email", { method: "POST", body: { token }, signal }), "verified")
}

export async function resendVerification(email: string, signal?: AbortSignal): Promise<void> {
  expectStatus(await apiRequest("/api/auth/resend-verification", { method: "POST", body: { email }, signal }), "accepted")
}

export async function logout(signal?: AbortSignal): Promise<void> {
  await apiRequest("/api/auth/logout", { method: "POST", signal })
}

export async function logoutAll(signal?: AbortSignal): Promise<void> {
  await apiRequest("/api/auth/logout-all", { method: "POST", signal })
}

export async function forgotPassword(email: string, signal?: AbortSignal): Promise<void> {
  expectStatus(await apiRequest("/api/auth/forgot-password", { method: "POST", body: { email }, signal }), "accepted")
}

export async function resetPassword(token: string, password: string, signal?: AbortSignal): Promise<void> {
  expectStatus(await apiRequest("/api/auth/reset-password", { method: "POST", body: { token, password }, signal }), "password_reset")
}

/** 204 on success; every session (this one included) is revoked by the server. */
export async function changePassword(currentPassword: string, newPassword: string, signal?: AbortSignal): Promise<void> {
  await apiRequest("/api/auth/change-password", { method: "POST", body: { current_password: currentPassword, new_password: newPassword }, signal })
}

/** 204 on success. `confirmation` must be exactly "DELETE". */
export async function deleteAccount(password: string, confirmation: string, signal?: AbortSignal): Promise<void> {
  await apiRequest("/api/auth/account", { method: "DELETE", body: { password, confirmation }, signal })
}
