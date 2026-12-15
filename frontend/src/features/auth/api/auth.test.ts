import { expect, it } from "vitest"
import { apiError, json, noContent, stubApi } from "@/test/api"
import { alice } from "@/test/authFixture"
import { ApiError } from "@/lib/http"
import { describeAuthError } from "@/features/auth/lib/errors"
import { changePassword, deleteAccount, forgotPassword, getCurrentUser, login, logout, logoutAll, register, resendVerification, resetPassword, verifyEmail } from "./auth"

const PASSWORD = "a long passphrase for testing"
const TOKEN = "T".repeat(43)

it("calls every endpoint with the backend's contract", async () => {
  const api = stubApi(call => {
    if (call.path === "/api/auth/me" || call.path === "/api/auth/login") return json({ user: alice })
    if (call.path === "/api/auth/register" || call.path === "/api/auth/resend-verification") return json({ status: "accepted", message: "generic" }, 202)
    if (call.path === "/api/auth/verify-email") return json({ status: "verified" })
    return noContent()
  })
  expect(await getCurrentUser()).toEqual(alice)
  expect(await login(alice.email, PASSWORD)).toEqual(alice)
  await register(alice.email, PASSWORD)
  await verifyEmail(TOKEN)
  await resendVerification(alice.email)
  await logout()
  await logoutAll()
  expect(api.calls.map(c => `${c.method} ${c.path}`)).toEqual([
    "GET /api/auth/me", "POST /api/auth/login", "POST /api/auth/register", "POST /api/auth/verify-email",
    "POST /api/auth/resend-verification", "POST /api/auth/logout", "POST /api/auth/logout-all",
  ])
  expect(api.calls[1].body).toEqual({ email: alice.email, password: PASSWORD })
  expect(api.calls[3].body).toEqual({ token: TOKEN })
  expect(api.calls[4].body).toEqual({ email: alice.email })
  for (const call of api.calls.slice(1)) expect(call.headers["X-EVCIQ-CSRF"]).toBe("1")
  expect(api.calls[0].headers["X-EVCIQ-CSRF"]).toBeUndefined()
  expect(api.unexpected).toEqual([])
})

it.each([
  {}, { user: null }, { user: { ...alice, id: "not-a-uuid" } }, { user: { ...alice, email: "no-at-sign" } },
  { user: { ...alice, created_at: "yesterday" } }, { user: { ...alice, email_verified_at: 5 } }, { status: "ok" },
])("rejects malformed user payloads %#", async payload => {
  stubApi(() => json(payload))
  await expect(getCurrentUser()).rejects.toMatchObject({ kind: "malformed" })
})

it("returns only the documented user fields", async () => {
  stubApi(() => json({ user: { ...alice, password_hash: "$argon2id$secret", session_token: "x" } }))
  expect(Object.keys(await getCurrentUser()).sort()).toEqual(["created_at", "email", "email_verified_at", "id"])
})

it("rejects unexpected success bodies for register and verification", async () => {
  stubApi(() => json({ status: "something-else" }, 202))
  await expect(register(alice.email, PASSWORD)).rejects.toMatchObject({ kind: "malformed" })
  await expect(verifyEmail(TOKEN)).rejects.toMatchObject({ kind: "malformed" })
})

it.each([
  [apiError(401, "invalid_credentials"), "login", "Email or password is incorrect."],
  [apiError(403, "email_verification_required"), "login", "Verify your email address"],
  [apiError(403, "csrf_rejected"), "login", "cross-site protection"],
  [apiError(403, "auth_api_disabled"), "login", "turned off"],
  [apiError(429, "rate_limited", { "Retry-After": "600" }), "login", "try again in about 10 minutes"],
  [apiError(400, "invalid_verification_token"), "verify", "invalid, has expired, or was already used"],
  [apiError(422, "invalid_email"), "register", "valid email"],
  [apiError(422, "password_too_short"), "register", "at least 15"],
  [apiError(422, "password_too_long"), "register", "128 characters or fewer"],
  [apiError(422, "password_too_common"), "register", "too common"],
  [Response.json({ detail: [{ msg: "x" }] }, { status: 422 }), "register", "Check the details"],
  [apiError(503, "auth_busy", { "Retry-After": "5" }), "login", "busy right now. Try again in about 5 seconds"],
  [apiError(503, "auth_storage_unavailable"), "login", "temporarily unavailable"],
] as const)("maps %#: backend errors to safe messages", async (response, action, text) => {
  stubApi(() => response.clone())
  const error = await login(alice.email, PASSWORD).catch(e => e)
  const problem = describeAuthError(error, action)
  expect(problem.message).toContain(text)
  expect(problem.message).not.toContain("Server-side message")
  expect(problem.message).not.toContain(PASSWORD)
})

it("flags verification-required, rejected tokens, disabled accounts and field errors", () => {
  expect(describeAuthError(new ApiError("http", 403, "email_verification_required"), "login").needsVerification).toBe(true)
  expect(describeAuthError(new ApiError("http", 400, "invalid_verification_token"), "verify").tokenRejected).toBe(true)
  expect(describeAuthError(new ApiError("http", 403, "auth_api_disabled"), "check").disabled).toBe(true)
  expect(describeAuthError(new ApiError("http", 422, "password_too_common"), "register").field).toBe("password")
  expect(describeAuthError(new ApiError("network"), "login").message).toContain("couldn't reach")
  expect(describeAuthError(new Error("SECRET"), "login").message).not.toContain("SECRET")
})

it("calls the account-lifecycle endpoints with the backend's contract", async () => {
  const api = stubApi(call => {
    if (call.path === "/api/auth/forgot-password") return json({ status: "accepted", message: "generic" }, 202)
    if (call.path === "/api/auth/reset-password") return json({ status: "password_reset" })
    return noContent()
  })
  await forgotPassword(alice.email)
  await resetPassword(TOKEN, PASSWORD)
  await changePassword(PASSWORD, "a different long passphrase")
  await deleteAccount(PASSWORD, "DELETE")
  expect(api.calls.map(c => `${c.method} ${c.path}`)).toEqual([
    "POST /api/auth/forgot-password", "POST /api/auth/reset-password", "POST /api/auth/change-password", "DELETE /api/auth/account",
  ])
  expect(api.calls.map(c => c.body)).toEqual([
    { email: alice.email }, { token: TOKEN, password: PASSWORD },
    { current_password: PASSWORD, new_password: "a different long passphrase" }, { password: PASSWORD, confirmation: "DELETE" },
  ])
  for (const call of api.calls) expect(call.headers["X-EVCIQ-CSRF"]).toBe("1")
})

it("rejects unexpected success bodies for forgot and reset", async () => {
  stubApi(() => json({ status: "nope" }))
  await expect(forgotPassword(alice.email)).rejects.toMatchObject({ kind: "malformed" })
  await expect(resetPassword(TOKEN, PASSWORD)).rejects.toMatchObject({ kind: "malformed" })
})

it.each([
  [new ApiError("http", 400, "invalid_reset_token"), "reset", { tokenRejected: true }],
  [new ApiError("http", 400, "current_password_incorrect"), "change", { field: "current" }],
  [new ApiError("http", 422, "password_unchanged"), "change", { field: "password" }],
  [new ApiError("http", 422, "deletion_not_confirmed"), "delete", { field: "confirmation" }],
  [new ApiError("http", 409, "credentials_changed"), "change", { signedOut: true }],
  [new ApiError("http", 401, "not_authenticated"), "delete", { signedOut: true }],
] as const)("maps lifecycle error %# to the right flag", (error, action, expected) => {
  expect(describeAuthError(error, action)).toMatchObject(expected)
})
