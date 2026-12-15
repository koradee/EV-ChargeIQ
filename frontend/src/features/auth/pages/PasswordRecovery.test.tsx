import { screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { apiError, deferred, json, stubApi, type ApiCall } from "@/test/api"
import { alice, meResponse, renderApp } from "@/test/authFixture"

const TOKEN = "Rs7Qm3x_K2pL9nR4sW7yZ1aB5cD6eF0gH-jM2kN8oPq"
const NEW_PASSWORD = "a fresh passphrase for testing"
const location = () => screen.getByTestId("location").textContent

function backend(route: (call: ApiCall) => Response | Promise<Response> | undefined, me: () => Response = () => apiError(401, "not_authenticated")) {
  return stubApi(call => (call.path === "/api/auth/me" ? me() : route(call)))
}
let spies: ReturnType<typeof vi.spyOn>[] = []
beforeEach(() => {
  localStorage.clear()
  spies = (["log", "info", "warn", "error", "debug"] as const).map(level => vi.spyOn(console, level))
})
afterEach(() => vi.restoreAllMocks())

// --- forgot password -----------------------------------------------------------

it("validates the email accessibly before calling the server", async () => {
  const api = backend(() => json({ status: "accepted", message: "x" }, 202))
  const user = userEvent.setup()
  renderApp("/forgot-password")
  await user.click(await screen.findByRole("button", { name: "Send reset link" }))
  const email = screen.getByLabelText("Email address")
  expect(email).toHaveFocus()
  expect(email).toHaveAttribute("aria-invalid", "true")
  expect(email).toHaveAccessibleDescription("Enter the email address for your account.")
  expect(api.of("POST", "/api/auth/forgot-password")).toHaveLength(0)
})

it.each(["driver@example.com", "nobody@example.com"])("shows one generic message for any address (%s), with the dev outbox hint", async address => {
  const reply = deferred()
  const api = backend(call => (call.path === "/api/auth/forgot-password" ? reply.promise : undefined))
  const user = userEvent.setup()
  renderApp("/forgot-password")
  await user.type(await screen.findByLabelText("Email address"), address)
  await user.click(screen.getByRole("button", { name: "Send reset link" }))
  expect(screen.getByRole("button", { name: /Sending/ })).toBeDisabled()
  await user.keyboard("{Enter}")
  reply.resolve(json({ status: "accepted", message: "If an account exists…" }, 202))
  expect(await screen.findByText(/If an account exists for this email address, we've sent a link/)).toBeVisible()
  expect(screen.getByText(/backend\/\.dev-outbox\//)).toBeVisible()
  expect(screen.getByRole("link", { name: "Back to sign in" })).toHaveAttribute("href", "/login")
  expect(api.of("POST", "/api/auth/forgot-password")).toHaveLength(1)
  expect(api.of("POST", "/api/auth/forgot-password")[0]).toMatchObject({ body: { email: address }, headers: expect.objectContaining({ "X-EVCIQ-CSRF": "1" }) })
})

it("explains rate limiting with Retry-After", async () => {
  backend(() => apiError(429, "rate_limited", { "Retry-After": "1800" }))
  const user = userEvent.setup()
  renderApp("/forgot-password")
  await user.type(await screen.findByLabelText("Email address"), "driver@example.com")
  await user.click(screen.getByRole("button", { name: "Send reset link" }))
  expect(await screen.findByRole("alert")).toHaveTextContent("try again in about 30 minutes")
})

// --- reset password ---------------------------------------------------------------

it("strips the token from the address straight away and sends nothing until the user submits", async () => {
  const api = backend(() => json({ status: "password_reset" }))
  const view = renderApp(`/reset-password#token=${TOKEN}`)
  await waitFor(() => expect(location()).toBe("/reset-password"))
  expect(await screen.findByRole("heading", { name: "Choose a new password" })).toBeVisible()
  expect(api.of("POST", "/api/auth/reset-password")).toHaveLength(0) // StrictMode mount sends nothing
  expect(view.container.innerHTML).not.toContain(TOKEN)
})

it("resets once, never signs in, and keeps the token out of storage and logs", async () => {
  const api = backend(call => (call.path === "/api/auth/reset-password" ? json({ status: "password_reset" }) : undefined))
  const user = userEvent.setup()
  const view = renderApp(`/reset-password#token=${TOKEN}`)
  await user.type(await screen.findByLabelText("New password"), NEW_PASSWORD)
  await user.type(screen.getByLabelText("Confirm new password"), NEW_PASSWORD)
  await user.click(screen.getByRole("button", { name: "Reset password" }))
  expect(await screen.findByRole("heading", { name: "Password changed" })).toBeVisible()
  expect(screen.getByRole("link", { name: "Continue to sign in" })).toHaveAttribute("href", "/login")
  expect(api.of("POST", "/api/auth/reset-password")).toEqual([expect.objectContaining({ body: { token: TOKEN, password: NEW_PASSWORD } })])
  expect(api.of("POST", "/api/auth/login")).toHaveLength(0)
  expect(view.container.innerHTML).not.toContain(TOKEN)
  expect(view.container.innerHTML).not.toContain(NEW_PASSWORD)
  const stored = JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }) + document.cookie
  expect(stored).not.toContain(TOKEN)
  expect(stored).not.toContain(NEW_PASSWORD)
  for (const spy of spies) expect(JSON.stringify(spy.mock.calls)).not.toContain(TOKEN)
})

it.each([
  [{ password: "too short", confirm: "too short" }, "Use at least 15 characters (currently 9)."],
  [{ password: NEW_PASSWORD, confirm: "something else entirely" }, "The passwords don't match."],
])("validates the new password before sending (%#)", async ({ password, confirm }, message) => {
  const api = backend(() => json({ status: "password_reset" }))
  const user = userEvent.setup()
  renderApp(`/reset-password#token=${TOKEN}`)
  await user.type(await screen.findByLabelText("New password"), password)
  await user.type(screen.getByLabelText("Confirm new password"), confirm)
  await user.click(screen.getByRole("button", { name: "Reset password" }))
  expect(screen.getByText(message)).toBeVisible()
  expect(api.of("POST", "/api/auth/reset-password")).toHaveLength(0)
})

it("shows the backend's password-policy rejection on the field and keeps the link usable", async () => {
  let attempt = 0
  backend(call => (call.path === "/api/auth/reset-password" ? (++attempt === 1 ? apiError(422, "password_too_common") : json({ status: "password_reset" })) : undefined))
  const user = userEvent.setup()
  renderApp(`/reset-password#token=${TOKEN}`)
  const password = await screen.findByLabelText("New password")
  await user.type(password, "aaaaaaaaaaaaaaaaaaaa")
  await user.type(screen.getByLabelText("Confirm new password"), "aaaaaaaaaaaaaaaaaaaa")
  await user.click(screen.getByRole("button", { name: "Reset password" }))
  expect(await screen.findByText(/too common/)).toBeVisible()
  expect(password).toHaveAttribute("aria-invalid", "true")
  expect(screen.getByRole("heading", { name: "Choose a new password" })).toBeVisible()
})

it("handles an invalid, expired or reused link by offering a new one", async () => {
  backend(call => (call.path === "/api/auth/reset-password" ? apiError(400, "invalid_reset_token") : undefined))
  const user = userEvent.setup()
  renderApp(`/reset-password#token=${TOKEN}`)
  await user.type(await screen.findByLabelText("New password"), NEW_PASSWORD)
  await user.type(screen.getByLabelText("Confirm new password"), NEW_PASSWORD)
  await user.click(screen.getByRole("button", { name: "Reset password" }))
  expect(await screen.findByRole("heading", { name: "This link can't be used" })).toBeVisible()
  expect(screen.getByRole("link", { name: "Request a new reset link" })).toHaveAttribute("href", "/forgot-password")
})

it("keeps the token in memory after a network failure so the user can retry", async () => {
  let online = false
  const api = backend(call => {
    if (call.path !== "/api/auth/reset-password") return undefined
    if (!online) throw new TypeError("offline")
    return json({ status: "password_reset" })
  })
  const user = userEvent.setup()
  renderApp(`/reset-password#token=${TOKEN}`)
  await user.type(await screen.findByLabelText("New password"), NEW_PASSWORD)
  await user.type(screen.getByLabelText("Confirm new password"), NEW_PASSWORD)
  await user.click(screen.getByRole("button", { name: "Reset password" }))
  expect(await screen.findByRole("alert")).toHaveTextContent("couldn't reach")
  expect(screen.getByRole("alert")).toHaveTextContent("still held in this tab")
  online = true
  await user.click(screen.getByRole("button", { name: "Reset password" }))
  expect(await screen.findByRole("heading", { name: "Password changed" })).toBeVisible()
  expect(api.of("POST", "/api/auth/reset-password").map(c => c.body)).toEqual([{ token: TOKEN, password: NEW_PASSWORD }, { token: TOKEN, password: NEW_PASSWORD }])
})

it("asks for the emailed link when there is no valid token", async () => {
  backend(() => undefined)
  renderApp("/reset-password#token=short")
  expect(await screen.findByRole("heading", { name: "Open your reset link" })).toBeVisible()
  await waitFor(() => expect(location()).toBe("/reset-password"))
})

it("re-checks this browser's sign-in after a reset, since every session was revoked", async () => {
  let signedIn = true
  const api = backend(call => {
    if (call.path === "/api/auth/reset-password") { signedIn = false; return json({ status: "password_reset" }) }
    return undefined
  }, () => (signedIn ? json(meResponse(alice)) : apiError(401, "not_authenticated")))
  const user = userEvent.setup()
  renderApp(`/reset-password#token=${TOKEN}`)
  await user.type(await screen.findByLabelText("New password"), NEW_PASSWORD)
  await user.type(screen.getByLabelText("Confirm new password"), NEW_PASSWORD)
  await user.click(screen.getByRole("button", { name: "Reset password" }))
  await screen.findByRole("heading", { name: "Password changed" })
  await waitFor(() => expect(api.of("GET", "/api/auth/me")).toHaveLength(2))
  expect(await screen.findByRole("banner")).toHaveTextContent("Sign in")
})
