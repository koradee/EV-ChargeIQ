import { screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { apiError, json, stubApi, type ApiCall } from "@/test/api"
import { renderApp } from "@/test/authFixture"

const TOKEN = "Vt8Qm3x_K2pL9nR4sW7yZ1aB5cD6eF0gH-jM2kN8oPq"
const location = () => screen.getByTestId("location").textContent

function backend(verify: (call: ApiCall) => Response) {
  return stubApi(call => {
    if (call.path === "/api/auth/me") return apiError(401, "not_authenticated")
    if (call.path === "/api/auth/verify-email") return verify(call)
    if (call.path === "/api/auth/resend-verification") return json({ status: "accepted", message: "x" }, 202)
    return undefined
  })
}
let consoleSpies: ReturnType<typeof vi.spyOn>[] = []
beforeEach(() => {
  localStorage.clear()
  consoleSpies = (["log", "info", "warn", "error", "debug"] as const).map(level => vi.spyOn(console, level))
})
afterEach(() => vi.restoreAllMocks())

it("reads the token once, strips it from the address, verifies once under StrictMode, and never shows or stores it", async () => {
  expect(TOKEN).toHaveLength(43)
  const api = backend(() => json({ status: "verified" }))
  const view = renderApp(`/verify-email#token=${TOKEN}`)
  await waitFor(() => expect(location()).toBe("/verify-email"))
  expect(await screen.findByRole("heading", { name: "Email verified" })).toBeVisible()
  expect(api.of("POST", "/api/auth/verify-email")).toHaveLength(1)
  expect(api.of("POST", "/api/auth/verify-email")[0].body).toEqual({ token: TOKEN })
  expect(api.of("POST", "/api/auth/verify-email")[0].headers["X-EVCIQ-CSRF"]).toBe("1")
  expect(view.container.innerHTML).not.toContain(TOKEN)
  expect(JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage })).not.toContain(TOKEN)
  for (const spy of consoleSpies) expect(JSON.stringify(spy.mock.calls)).not.toContain(TOKEN)
  expect(screen.getByRole("link", { name: "Continue to sign in" })).toHaveAttribute("href", "/login")
  expect(api.of("POST", "/api/auth/login")).toHaveLength(0) // no automatic sign-in
})

it.each(["invalid_verification_token"])("explains an invalid, expired or reused link (%s) and offers a new one", async code => {
  const api = backend(() => apiError(400, code))
  const user = userEvent.setup()
  renderApp(`/verify-email#token=${TOKEN}`)
  expect(await screen.findByRole("heading", { name: "This link can't be used" })).toBeVisible()
  expect(screen.getByRole("alert")).toHaveTextContent("invalid, has expired, or was already used")
  expect(location()).toBe("/verify-email")
  await user.type(screen.getByLabelText("Email address"), "driver@example.com")
  await user.click(screen.getByRole("button", { name: "Send a new verification link" }))
  expect(await screen.findByText(/we've sent a new link/)).toBeVisible()
  expect(api.of("POST", "/api/auth/verify-email")).toHaveLength(1)
})

it("keeps the token in memory after a network failure so the user can retry", async () => {
  let online = false
  const api = backend(() => { if (!online) throw new TypeError("offline"); return json({ status: "verified" }) })
  const user = userEvent.setup()
  renderApp(`/verify-email#token=${TOKEN}`)
  expect(await screen.findByRole("heading", { name: "We couldn't finish verifying" })).toBeVisible()
  expect(location()).toBe("/verify-email")
  online = true
  await user.click(screen.getByRole("button", { name: "Try again" }))
  expect(await screen.findByRole("heading", { name: "Email verified" })).toBeVisible()
  expect(api.of("POST", "/api/auth/verify-email").map(c => c.body)).toEqual([{ token: TOKEN }, { token: TOKEN }])
})

it("handles rate limiting as retryable", async () => {
  backend(() => apiError(429, "rate_limited", { "Retry-After": "120" }))
  renderApp(`/verify-email#token=${TOKEN}`)
  expect(await screen.findByRole("alert")).toHaveTextContent("try again in about 2 minutes")
  expect(screen.getByRole("button", { name: "Try again" })).toBeVisible()
})

it.each(["", "#token=short", "#token=" + TOKEN + "extra", "#something-else"])("asks for the emailed link when the fragment has no valid token (%j)", async hash => {
  const api = backend(() => json({ status: "verified" }))
  renderApp(`/verify-email${hash}`)
  expect(await screen.findByRole("heading", { name: "Open your verification link" })).toBeVisible()
  expect(screen.getByText(/backend\/\.dev-outbox\//)).toBeVisible()
  await waitFor(() => expect(location()).toBe("/verify-email"))
  expect(api.of("POST", "/api/auth/verify-email")).toHaveLength(0)
})
