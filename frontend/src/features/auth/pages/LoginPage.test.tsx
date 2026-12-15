import { screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { apiError, deferred, json, stubApi, type ApiCall } from "@/test/api"
import { alice, meResponse, renderApp } from "@/test/authFixture"
import { sessionPage } from "@/test/sessionFixture"

const PASSWORD = "plug in, charge up, drive far"
const location = () => screen.getByTestId("location").textContent

function backend(login: (call: ApiCall) => Response | Promise<Response>, extra?: (call: ApiCall) => Response | undefined) {
  return stubApi(call => {
    if (call.path === "/api/auth/me") return apiError(401, "not_authenticated")
    if (call.path === "/api/auth/login") return login(call)
    if (call.path === "/api/sessions") return json(sessionPage([]))
    return extra?.(call)
  })
}
async function fillAndSubmit(user = userEvent.setup(), email = alice.email, password = PASSWORD) {
  await screen.findByRole("heading", { name: "Sign in" })
  await user.type(await screen.findByLabelText("Email address"), email)
  await user.type(screen.getByLabelText("Password"), password)
  await user.click(screen.getByRole("button", { name: "Sign in" }))
  return user
}

beforeEach(() => localStorage.clear())
afterEach(() => vi.restoreAllMocks())

it("offers password-manager-friendly fields, a visibility toggle, and a working recovery link", async () => {
  backend(() => json(meResponse(alice)))
  const user = userEvent.setup()
  renderApp("/login")
  const email = await screen.findByLabelText("Email address")
  const password = screen.getByLabelText("Password")
  expect(email).toHaveAttribute("autocomplete", "username")
  expect(email).toHaveAttribute("type", "email")
  expect(password).toHaveAttribute("autocomplete", "current-password")
  expect(password).toHaveAttribute("type", "password")
  await user.click(screen.getByRole("button", { name: "Show password" }))
  expect(password).toHaveAttribute("type", "text")
  expect(screen.getByRole("button", { name: "Hide password" })).toHaveAttribute("aria-pressed", "true")
  await user.click(screen.getByRole("button", { name: "Hide password" }))
  expect(password).toHaveAttribute("type", "password")
  // Phase 9E: password recovery exists, so the link leads to a real page.
  expect(screen.getByRole("link", { name: "Forgot password?" })).toHaveAttribute("href", "/forgot-password")
  expect(screen.getByRole("link", { name: "Create an account" })).toHaveAttribute("href", "/register")
})

it("allows pasting a password", async () => {
  backend(() => json(meResponse(alice)))
  const user = userEvent.setup()
  renderApp("/login")
  const password = await screen.findByLabelText("Password")
  await user.click(password)
  await user.paste(PASSWORD)
  expect(password).toHaveValue(PASSWORD)
})

it("validates empty fields without calling the server and focuses the first problem", async () => {
  const api = backend(() => json(meResponse(alice)))
  const user = userEvent.setup()
  renderApp("/login")
  await user.click(await screen.findByRole("button", { name: "Sign in" }))
  expect(screen.getByText("Enter the email address for your account.")).toBeVisible()
  expect(screen.getByText("Enter your password.")).toBeVisible()
  expect(screen.getByLabelText("Email address")).toHaveFocus()
  expect(screen.getByLabelText("Email address")).toHaveAttribute("aria-invalid", "true")
  expect(api.of("POST", "/api/auth/login")).toHaveLength(0)
})

it("signs in once, then goes to the journal by default", async () => {
  const response = deferred()
  const api = backend(() => response.promise)
  renderApp("/login")
  const user = await fillAndSubmit()
  expect(screen.getByRole("button", { name: /Signing in/ })).toBeDisabled()
  await user.keyboard("{Enter}")
  response.resolve(json(meResponse(alice)))
  await waitFor(() => expect(location()).toBe("/sessions"))
  expect(api.of("POST", "/api/auth/login")).toHaveLength(1)
  expect(api.of("POST", "/api/auth/login")[0].body).toEqual({ email: alice.email, password: PASSWORD })
  expect(await screen.findByText("No sessions recorded yet")).toBeVisible()
  expect(api.of("POST", "/api/sessions")).toHaveLength(0) // signing in never creates a record
})

it.each([
  ["/login?returnTo=/planner", "/planner"],
  ["/login?returnTo=//evil.example", "/sessions"],
  ["/login?returnTo=https://evil.example", "/sessions"],
  ["/login?returnTo=/\\evil.example", "/sessions"],
  ["/login?returnTo=/login", "/sessions"],
])("returns to a validated internal path (%s → %s)", async (entry, expected) => {
  backend(() => json(meResponse(alice)))
  renderApp(entry)
  await fillAndSubmit()
  await waitFor(() => expect(location()).toBe(expected))
})

it("shows one generic message for wrong credentials and unknown accounts", async () => {
  backend(() => apiError(401, "invalid_credentials"))
  renderApp("/login")
  await fillAndSubmit()
  expect(await screen.findByRole("alert")).toHaveTextContent("Email or password is incorrect.")
  expect(screen.getByRole("alert")).not.toHaveTextContent("Server-side message")
  expect(location()).toBe("/login")
  expect(screen.getByLabelText("Email address")).toHaveValue(alice.email)
})

it("explains unverified accounts and offers a generic resend", async () => {
  const api = backend(() => apiError(403, "email_verification_required"),
    call => (call.path === "/api/auth/resend-verification" ? json({ status: "accepted", message: "x" }, 202) : undefined))
  renderApp("/login")
  const user = await fillAndSubmit()
  expect(await screen.findByText(/Verify your email address before signing in/)).toBeVisible()
  await user.click(screen.getByRole("button", { name: "Send a new verification link" }))
  expect(await screen.findByText(/If this address has an account that still needs verification/)).toBeVisible()
  expect(api.of("POST", "/api/auth/resend-verification")[0].body).toEqual({ email: alice.email })
})

it("explains rate limiting using Retry-After", async () => {
  backend(() => apiError(429, "rate_limited", { "Retry-After": "540" }))
  renderApp("/login")
  await fillAndSubmit()
  expect(await screen.findByRole("alert")).toHaveTextContent("Too many attempts. For your security, try again in about 9 minutes.")
  expect(screen.getByRole("button", { name: "Sign in" })).toBeEnabled()
})

it.each([
  [apiError(403, "csrf_rejected"), "cross-site protection"],
  [apiError(503, "auth_busy", { "Retry-After": "5" }), "busy"],
  [apiError(503, "auth_storage_unavailable"), "temporarily unavailable"],
])("reports other failures safely (%#)", async (response, text) => {
  backend(() => response)
  renderApp("/login")
  await fillAndSubmit()
  expect(await screen.findByRole("alert")).toHaveTextContent(text)
})

it("reports a network failure without signing out or losing the form", async () => {
  backend(() => { throw new TypeError("offline") })
  renderApp("/login")
  await fillAndSubmit()
  expect(await screen.findByRole("alert")).toHaveTextContent("couldn't reach")
  expect(screen.getByLabelText("Password")).toHaveValue(PASSWORD)
})

it("sends already signed-in users straight on instead of showing the form", async () => {
  stubApi(call => (call.path === "/api/auth/me" ? json(meResponse(alice)) : json(sessionPage([]))))
  renderApp("/login?returnTo=/planner")
  await waitFor(() => expect(location()).toBe("/planner"))
  expect(screen.queryByLabelText("Password")).not.toBeInTheDocument()
})

it("explains when accounts are disabled on the backend", async () => {
  stubApi(() => apiError(403, "auth_api_disabled"))
  renderApp("/login")
  expect(await screen.findByRole("heading", { name: "Accounts are turned off" })).toBeVisible()
  expect(screen.queryByLabelText("Password")).not.toBeInTheDocument()
})

it("does not offer sign-in in a production build", () => {
  vi.stubEnv("DEV", false)
  const api = stubApi(() => json(meResponse(alice)))
  renderApp("/login")
  expect(screen.getByRole("heading", { name: "Accounts aren't available here yet" })).toBeVisible()
  expect(within(screen.getByRole("banner")).queryByRole("link", { name: /Sign in/ })).not.toBeInTheDocument()
  expect(api.calls).toEqual([])
  vi.unstubAllEnvs()
})

it.each([
  ["password_changed", "Your password was changed and every device was signed out."],
  ["account_deleted", "Your account and its charging history were deleted."],
])("explains why the user was signed out (%s)", async (reason, text) => {
  backend(() => json(meResponse(alice)))
  renderApp({ pathname: "/login", state: { reason } })
  expect(await screen.findByText(new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))).toBeVisible()
})

it("navigates from sign-in to the forgot-password page", async () => {
  backend(() => json(meResponse(alice)))
  const user = userEvent.setup()
  renderApp("/login")
  await user.click(await screen.findByRole("link", { name: "Forgot password?" }))
  expect(await screen.findByRole("heading", { name: "Forgot your password?" })).toBeVisible()
  expect(location()).toBe("/forgot-password")
})
